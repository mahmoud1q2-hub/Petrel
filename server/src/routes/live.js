import { Router } from 'express';
import { query } from '../db.js';
import { monitorStatus } from '../ai/monitor.js';
import { assess } from '../ai/policy.js';
import { requireAuth } from '../middleware/auth.js';
import { subscribe } from '../live/bus.js';
import { breach } from '../live/thresholds.js';

const router = Router();
router.use(requireAuth);

// Server-Sent Events: the browser keeps this open and hears about new readings, alerts and AI results.
router.get('/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\n\nevent: hello\ndata: {}\n\n');
  const off = subscribe(req.plantId, (ev) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`));
  const beat = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(beat); off(); });
});

const NO_DATA_MIN = () => Number(process.env.LIVE_NO_DATA_MIN) || 10;
const RANK = { critical: 0, warning: 1, no_data: 2, normal: 3, no_sensors: 4 };

// One row per monitored machine: how it is doing right now.
router.get('/overview', async (req, res) => {
  const assets = await query(
    `SELECT a.asset_id, a.name, a.location, a.ai_equipment_type,
            (SELECT COUNT(*) FROM iot_sensor s WHERE s.asset_id = a.asset_id AND s.status = 'active') AS sensors,
            (SELECT TIMESTAMPDIFF(SECOND, MAX(r.recorded_at), NOW()) FROM sensor_reading r
               JOIN iot_sensor s ON s.sensor_id = r.sensor_id WHERE s.asset_id = a.asset_id) AS age_sec,
            (SELECT COALESCE(SUM(al.alert_level = 'critical'), 0) FROM sensor_alert al
               JOIN sensor_reading r ON r.reading_id = al.reading_id JOIN iot_sensor s ON s.sensor_id = r.sensor_id
              WHERE s.asset_id = a.asset_id AND al.status IN ('open','acknowledged')) AS critical_alerts,
            (SELECT COALESCE(SUM(al.alert_level = 'warning'), 0) FROM sensor_alert al
               JOIN sensor_reading r ON r.reading_id = al.reading_id JOIN iot_sensor s ON s.sensor_id = r.sensor_id
              WHERE s.asset_id = a.asset_id AND al.status IN ('open','acknowledged')) AS warning_alerts
       FROM asset a WHERE a.plant_id = ? AND a.status <> 'decommissioned'
     HAVING sensors > 0 OR ai_equipment_type IS NOT NULL
      ORDER BY a.name`, [req.plantId]);

  const latest = await query(
    `SELECT i.asset_id, i.equipment_type, i.output_json, i.received_at FROM ai_inference i
       JOIN asset a ON a.asset_id = i.asset_id
      WHERE a.plant_id = ? AND NOT EXISTS (SELECT 1 FROM ai_inference n WHERE n.asset_id = i.asset_id AND n.inference_id > i.inference_id)`,
    [req.plantId]);
  const ai = new Map(latest.map((r) => {
    const out = typeof r.output_json === 'string' ? JSON.parse(r.output_json) : r.output_json;
    return [r.asset_id, { ...assess(r.equipment_type, out), at: r.received_at }];
  }));

  const rows = assets.map((a) => {
    const result = ai.get(a.asset_id) || null;
    const critical = Number(a.critical_alerts); const warning = Number(a.warning_alerts);
    let condition = 'normal';
    if (critical > 0 || (result?.alert && result.severity === 'critical')) condition = 'critical';
    else if (warning > 0 || result?.alert) condition = 'warning';
    else if (a.sensors > 0 && (a.age_sec === null || a.age_sec > NO_DATA_MIN() * 60)) condition = 'no_data';
    else if (a.sensors === 0 && !result) condition = 'no_sensors';
    return {
      asset_id: a.asset_id, name: a.name, location: a.location, ai_equipment_type: a.ai_equipment_type,
      sensors: a.sensors, age_sec: a.age_sec, critical_alerts: critical, warning_alerts: warning, condition,
      ai: result && { summary: result.summary, severity: result.severity, alert: result.alert, at: result.at },
    };
  }).sort((x, y) => RANK[x.condition] - RANK[y.condition] || x.name.localeCompare(y.name));
  res.json({ assets: rows, noDataMinutes: NO_DATA_MIN() });
});

// The newest readings, with whether each one is outside its limits.
router.get('/readings', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 12, 1), 50);
  const rows = await query(
    `SELECT r.reading_id, r.\`value\`, TIMESTAMPDIFF(SECOND, r.recorded_at, NOW()) AS age_sec, s.sensor_type, s.unit, a.name AS asset,
            t.warning_low, t.warning_high, t.critical_low, t.critical_high
       FROM sensor_reading r JOIN iot_sensor s ON s.sensor_id = r.sensor_id JOIN asset a ON a.asset_id = s.asset_id
       LEFT JOIN sensor_threshold t ON t.sensor_id = s.sensor_id
      WHERE a.plant_id = ? ORDER BY r.reading_id DESC LIMIT ?`, [req.plantId, limit]);
  res.json(rows.map((r) => ({
    reading_id: r.reading_id, asset: r.asset, sensor_type: r.sensor_type, unit: r.unit,
    value: Number(r.value), age_sec: r.age_sec, level: breach(r, Number(r.value))?.level || 'normal',
  })));
});

// Alert history: open alerts and the ones that already cleared, newest first.
router.get('/alerts', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const onlyOpen = req.query.status === 'open';
  const rows = await query(
    `SELECT al.alert_id, al.alert_level, al.breach_direction, al.threshold_value, al.status, al.created_at,
            TIMESTAMPDIFF(SECOND, al.created_at, NOW()) AS age_sec,
            r.\`value\` AS reading, s.sensor_type, s.unit, a.name AS asset
       FROM sensor_alert al
       JOIN sensor_reading r ON r.reading_id = al.reading_id
       JOIN iot_sensor s ON s.sensor_id = r.sensor_id
       JOIN asset a ON a.asset_id = s.asset_id
      WHERE a.plant_id = ? ${onlyOpen ? "AND al.status IN ('open','acknowledged')" : ''}
      ORDER BY al.alert_id DESC LIMIT ?`, [req.plantId, limit]);
  res.json(rows.map((r) => ({ ...r, reading: Number(r.reading), threshold_value: Number(r.threshold_value) })));
});

router.get('/status', (_req, res) => res.json({ monitor: monitorStatus() }));

export default router;
