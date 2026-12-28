import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const OPEN = `('open','assigned','in_progress','on_hold')`;
const PRIORITY_ORDER = `FIELD(w.priority,'critical','high','medium','low')`;

// Latest health reading per asset in one plant (ignores decommissioned assets). Takes 1 parameter: plant id.
const LATEST_HEALTH = `
  SELECT h.asset_id, h.health_score FROM asset_health h
    JOIN asset a ON a.asset_id = h.asset_id AND a.status <> 'decommissioned' AND a.plant_id = ?
   WHERE NOT EXISTS (SELECT 1 FROM asset_health h2 WHERE h2.asset_id = h.asset_id
           AND (h2.recorded_at > h.recorded_at OR (h2.recorded_at = h.recorded_at AND h2.health_id > h.health_id)))`;

// Latest AI risk score per asset in one plant. Takes 1 parameter: plant id.
const LATEST_RISK = `
  SELECT rs.asset_id, rs.score, rs.severity, rs.failure_prediction_id FROM risk_score rs
    JOIN asset a ON a.asset_id = rs.asset_id AND a.status <> 'decommissioned' AND a.plant_id = ?
   WHERE NOT EXISTS (SELECT 1 FROM risk_score r2 WHERE r2.asset_id = rs.asset_id
           AND (r2.calculated_at > rs.calculated_at OR (r2.calculated_at = rs.calculated_at AND r2.risk_id > rs.risk_id)))`;

router.get('/manager', requireRole(...MANAGER_ROLES), async (req, res) => {
  const P = [req.plantId];
  const [
    [health], [monitored], [open], [today], [pending], priority,
    trend, [dist], byStatus, assetStatus, critical, [highRisk],
    alerts, [alertCount], spareParts, [lowStock], pmDue, [overdue],
  ] = await Promise.all([
    query(`SELECT ROUND(AVG(health_score)) AS value FROM (${LATEST_HEALTH}) l`, P),
    query(`SELECT COUNT(*) AS value FROM asset WHERE status <> 'decommissioned' AND plant_id = ?`, P),
    query(`SELECT COUNT(*) AS value FROM work_order w JOIN asset a ON a.asset_id = w.asset_id
            WHERE a.plant_id = ? AND w.status IN ${OPEN}`, P),
    query(`SELECT COUNT(*) AS value FROM work_order w JOIN asset a ON a.asset_id = w.asset_id
            WHERE a.plant_id = ? AND w.status IN ${OPEN} AND w.due_date = CURDATE()`, P),
    query(`SELECT COUNT(*) AS value FROM maintenance_recommendation mr
             JOIN risk_score rs ON rs.risk_id = mr.risk_id JOIN asset a ON a.asset_id = rs.asset_id
            WHERE a.plant_id = ? AND mr.status = 'pending'`, P),
    query(`SELECT w.work_order_id, w.title, a.name AS asset, w.priority, w.status, w.due_date
             FROM work_order w JOIN asset a ON a.asset_id = w.asset_id
            WHERE a.plant_id = ? AND w.status IN ${OPEN}
            ORDER BY ${PRIORITY_ORDER}, w.due_date IS NULL, w.due_date LIMIT 4`, P),
    query(`SELECT DATE(h.recorded_at) AS day, ROUND(AVG(h.health_score), 1) AS value
             FROM asset_health h JOIN asset a ON a.asset_id = h.asset_id
            WHERE a.plant_id = ? AND h.recorded_at >= DATE_SUB(CURDATE(), INTERVAL 13 DAY)
            GROUP BY DATE(h.recorded_at) ORDER BY day`, P),
    query(`SELECT COALESCE(SUM(health_score >= 80), 0) AS good,
                  COALESCE(SUM(health_score >= 60 AND health_score < 80), 0) AS warning,
                  COALESCE(SUM(health_score < 60), 0) AS critical
             FROM (${LATEST_HEALTH}) l`, P),
    query(`SELECT w.status, COUNT(*) AS count FROM work_order w JOIN asset a ON a.asset_id = w.asset_id
            WHERE a.plant_id = ? GROUP BY w.status`, P),
    query(`SELECT status, COUNT(*) AS count FROM asset WHERE plant_id = ? GROUP BY status`, P),
    query(`SELECT r.asset_id, a.name AS asset, a.location, r.score, r.severity,
                  fp.failure_probability, fp.predicted_failure_date
             FROM (${LATEST_RISK}) r
             JOIN asset a ON a.asset_id = r.asset_id
             LEFT JOIN failure_prediction fp ON fp.prediction_id = r.failure_prediction_id
            ORDER BY r.score DESC LIMIT 4`, P),
    query(`SELECT COUNT(*) AS value FROM (${LATEST_RISK}) r WHERE r.severity IN ('high','critical')`, P),
    query(`SELECT al.alert_id, al.alert_level, al.breach_direction, al.status, al.threshold_value, al.created_at,
                  r.\`value\` AS reading, s.sensor_type, s.unit, a.name AS asset
             FROM sensor_alert al
             JOIN sensor_reading r ON r.reading_id = al.reading_id
             JOIN iot_sensor s ON s.sensor_id = r.sensor_id
             JOIN asset a ON a.asset_id = s.asset_id
            WHERE a.plant_id = ? AND (al.status IN ('open','acknowledged') OR al.created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY))
            ORDER BY al.status = 'resolved', al.created_at DESC LIMIT 6`, P),
    query(`SELECT COUNT(*) AS total, COALESCE(SUM(al.alert_level = 'critical'), 0) AS critical
             FROM sensor_alert al
             JOIN sensor_reading r ON r.reading_id = al.reading_id
             JOIN iot_sensor s ON s.sensor_id = r.sensor_id
             JOIN asset a ON a.asset_id = s.asset_id
            WHERE a.plant_id = ? AND al.status IN ('open','acknowledged')`, P),
    query(`SELECT p.name, i.location, i.current_stock, i.reorder_point
             FROM inventory i JOIN spare_part p ON p.part_id = i.part_id
            WHERE p.plant_id = ? AND i.current_stock <= i.reorder_point
            ORDER BY i.current_stock / GREATEST(i.reorder_point, 1), p.name LIMIT 4`, P),
    query(`SELECT COUNT(*) AS value FROM inventory i JOIN spare_part p ON p.part_id = i.part_id
            WHERE p.plant_id = ? AND i.current_stock <= i.reorder_point`, P),
    query(`SELECT s.pm_schedule_id, s.title, a.name AS asset, s.next_due_date,
                  (s.next_due_date < CURDATE()) AS overdue
             FROM preventive_maintenance_schedule s JOIN asset a ON a.asset_id = s.asset_id
            WHERE a.plant_id = ? AND s.is_active AND s.next_due_date IS NOT NULL
              AND s.next_due_date <= DATE_ADD(CURDATE(), INTERVAL 14 DAY)
            ORDER BY s.next_due_date LIMIT 4`, P),
    query(`SELECT COUNT(*) AS value FROM work_order w JOIN asset a ON a.asset_id = w.asset_id
            WHERE a.plant_id = ? AND w.status IN ${OPEN} AND w.due_date < CURDATE()`, P),
  ]);

  const maintenance = assetStatus.find((r) => r.status === 'under_maintenance')?.count ?? 0;
  res.json({
    assetHealth: health.value, monitoredAssets: monitored.value,
    openWorkOrders: open.value, scheduledToday: today.value, overdueWorkOrders: overdue.value,
    aiPredictions: pending.value, priorityWorkOrders: priority,
    assetsUnderMaintenance: maintenance,
    healthTrend: trend, healthDistribution: dist, workOrdersByStatus: byStatus,
    criticalAssets: critical, highRiskAssets: highRisk.value,
    alerts, openAlerts: alertCount.total, criticalAlerts: alertCount.critical,
    sparePartsAtRisk: spareParts, lowStockItems: lowStock.value,
    pmDue: pmDue.map((p) => ({ ...p, overdue: !!p.overdue })),
  });
});

router.get('/technician', async (req, res) => {
  const me = req.user.id;
  const mine = `w.work_order_id IN (SELECT work_order_id FROM work_order_assignment
                                     WHERE technician_id = ? AND status IN ('pending','accepted'))`;
  const [[assigned], [progress], [done], list] = await Promise.all([
    query(`SELECT COUNT(*) AS value FROM work_order w WHERE ${mine} AND w.status IN ${OPEN}`, [me]),
    query(`SELECT COUNT(*) AS value FROM work_order w WHERE ${mine} AND w.status = 'in_progress'`, [me]),
    query(`SELECT COUNT(*) AS value FROM work_order w WHERE ${mine} AND w.status IN ('completed','closed')
             AND YEARWEEK(w.completed_at, 1) = YEARWEEK(CURDATE(), 1)`, [me]),
    query(`SELECT w.work_order_id, w.title, a.name AS asset, w.priority, w.status, w.due_date
             FROM work_order w JOIN asset a ON a.asset_id = w.asset_id
            WHERE ${mine} AND w.status IN ${OPEN}
            ORDER BY ${PRIORITY_ORDER}, w.due_date IS NULL, w.due_date LIMIT 6`, [me]),
  ]);
  res.json({ assigned: assigned.value, inProgress: progress.value, completedThisWeek: done.value, workOrders: list });
});

export default router;
