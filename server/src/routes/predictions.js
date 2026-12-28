import { Router } from 'express';
import { pool, query } from '../db.js';
import { DUE_DAYS } from '../ai/policy.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const predictions = await query(
    `SELECT fp.prediction_id, a.asset_id, a.name AS asset, fp.failure_probability, fp.warning_level,
            fp.predicted_failure_date, fp.predicted_condition, m.model_name, fp.predicted_at
       FROM failure_prediction fp
       JOIN asset a ON a.asset_id = fp.asset_id
       JOIN ai_model m ON m.model_id = fp.model_id
      WHERE a.plant_id = ?
        AND NOT EXISTS (SELECT 1 FROM failure_prediction n WHERE n.asset_id = fp.asset_id
                          AND (n.predicted_at > fp.predicted_at OR (n.predicted_at = fp.predicted_at AND n.prediction_id > fp.prediction_id)))
      ORDER BY fp.failure_probability DESC LIMIT 50`, [req.plantId]
  );
  const recommendations = await query(
    `SELECT mr.recommendation_id, mr.recommended_action, mr.priority, mr.status, mr.review_comment,
            a.asset_id, a.name AS asset, rs.score, rs.severity
       FROM maintenance_recommendation mr
       JOIN risk_score rs ON rs.risk_id = mr.risk_id
       JOIN asset a ON a.asset_id = rs.asset_id
      WHERE a.plant_id = ?
      ORDER BY mr.status = 'pending' DESC, FIELD(mr.priority,'critical','high','medium','low'), mr.created_at DESC LIMIT 50`, [req.plantId]
  );
  res.json({ predictions, recommendations });
});

router.patch('/recommendations/:id', requireRole(...MANAGER_ROLES), async (req, res) => {
  const { status, comment = null } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Choose approve or reject.' });
  const [own] = await query(
    `SELECT mr.recommendation_id, mr.recommended_action, mr.priority, rs.asset_id, rs.failure_prediction_id, a.name AS asset
       FROM maintenance_recommendation mr
       JOIN risk_score rs ON rs.risk_id = mr.risk_id JOIN asset a ON a.asset_id = rs.asset_id
      WHERE mr.recommendation_id = ? AND a.plant_id = ?`, [req.params.id, req.plantId]);
  if (!own) return res.status(404).json({ error: 'Recommendation not found.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE maintenance_recommendation SET status = ?, reviewed_by = ?, reviewed_at = NOW(), review_comment = ?
        WHERE recommendation_id = ?`, [status, req.user.id, comment, own.recommendation_id]);

    // A person approved the advice, so now (and only now) it becomes a work order.
    let workOrderId = null;
    if (status === 'approved') {
      const [[existing]] = await conn.query('SELECT work_order_id FROM work_order WHERE recommendation_id = ?', [own.recommendation_id]);
      if (existing) workOrderId = existing.work_order_id;
      else {
        const [wo] = await conn.query(
          `INSERT INTO work_order (asset_id, recommendation_id, failure_prediction_id, title, description, priority, status, due_date, created_by)
           VALUES (?,?,?,?,?,?, 'open', DATE_ADD(CURDATE(), INTERVAL ? DAY), ?)`,
          [own.asset_id, own.recommendation_id, own.failure_prediction_id, `AI recommendation: ${own.asset}`.slice(0, 200),
           own.recommended_action, own.priority, DUE_DAYS[own.priority] ?? 3, req.user.id]);
        workOrderId = wo.insertId;
      }
    }
    await conn.commit();
    res.json({ ok: true, work_order_id: workOrderId });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
});

export default router;
