import { Router } from 'express';
import { pool, query } from '../db.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const OPEN = ['open', 'assigned', 'in_progress', 'on_hold'];
const ALL_STATUS = [...OPEN, 'completed', 'closed', 'cancelled'];
const PRIORITIES = ['low', 'medium', 'high', 'critical'];
const isManager = (u) => MANAGER_ROLES.includes(u.role);
const MINE = `w.work_order_id IN (SELECT work_order_id FROM work_order_assignment
                                   WHERE technician_id = ? AND status IN ('pending','accepted'))`;

router.get('/', async (req, res) => {
  const { group = '', search = '' } = req.query; // group: open | done | all
  const where = ['a.plant_id = ?'];
  const params = [req.plantId];
  if (!isManager(req.user)) { where.push(MINE); params.push(req.user.id); }
  if (group === 'open') where.push(`w.status IN ('open','assigned','in_progress','on_hold')`);
  if (group === 'done') where.push(`w.status IN ('completed','closed')`);
  if (search) { where.push('(w.title LIKE ? OR a.name LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  const rows = await query(
    `SELECT w.work_order_id, w.title, w.description, w.priority, w.status, w.due_date, w.completed_at,
            a.asset_id, a.name AS asset,
            (SELECT GROUP_CONCAT(u.full_name SEPARATOR ', ')
               FROM work_order_assignment wa JOIN app_user u ON u.user_id = wa.technician_id
              WHERE wa.work_order_id = w.work_order_id AND wa.status IN ('pending','accepted')) AS technicians
       FROM work_order w JOIN asset a ON a.asset_id = w.asset_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY FIELD(w.priority,'critical','high','medium','low'), w.created_at DESC LIMIT 200`,
    params
  );
  res.json(rows);
});

// A work order needs exactly one source (schema rule), so a manually created one
// is recorded together with a maintenance issue reported by the creator.
router.post('/', requireRole(...MANAGER_ROLES), async (req, res) => {
  const { asset_id, title, description = null, priority = 'medium', due_date = null, technician_id = null } = req.body || {};
  if (!asset_id || !title?.trim()) return res.status(400).json({ error: 'Choose an asset and enter a title.' });
  if (!PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Priority is not valid.' });

  const [ownAsset] = await query('SELECT asset_id FROM asset WHERE asset_id = ? AND plant_id = ?', [asset_id, req.plantId]);
  if (!ownAsset) return res.status(400).json({ error: 'That asset does not exist.' });
  if (technician_id) {
    const [ownTech] = await query(`SELECT user_id FROM app_user WHERE user_id = ? AND plant_id = ? AND status = 'active'`, [technician_id, req.plantId]);
    if (!ownTech) return res.status(400).json({ error: 'That technician does not exist.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [issue] = await conn.query(
      'INSERT INTO maintenance_issue (asset_id, reported_by, description, severity) VALUES (?,?,?,?)',
      [asset_id, req.user.id, description || title, priority]
    );
    const [wo] = await conn.query(
      `INSERT INTO work_order (asset_id, maintenance_issue_id, title, description, priority, status, due_date, created_by)
       VALUES (?,?,?,?,?,?,?,?)`,
      [asset_id, issue.insertId, title.trim(), description, priority, technician_id ? 'assigned' : 'open', due_date || null, req.user.id]
    );
    if (technician_id) {
      await conn.query('INSERT INTO work_order_assignment (work_order_id, technician_id, assigned_by) VALUES (?,?,?)',
        [wo.insertId, technician_id, req.user.id]);
      await conn.query(
        `INSERT INTO notification (user_id, title, message, notification_type) VALUES (?,?,?, 'work_order_assigned')`,
        [technician_id, 'New work order', title.trim()]
      );
    }
    await conn.commit();
    res.status(201).json({ work_order_id: wo.insertId });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_NO_REFERENCED_ROW_2') return res.status(400).json({ error: 'That asset or technician does not exist.' });
    throw e;
  } finally {
    conn.release();
  }
});

router.patch('/:id/status', async (req, res) => {
  const { status } = req.body || {};
  if (!ALL_STATUS.includes(status)) return res.status(400).json({ error: 'Status is not valid.' });
  const [own] = await query(
    'SELECT w.work_order_id FROM work_order w JOIN asset a ON a.asset_id = w.asset_id WHERE w.work_order_id = ? AND a.plant_id = ?',
    [req.params.id, req.plantId]);
  if (!own) return res.status(404).json({ error: 'Work order not found.' });
  if (!isManager(req.user)) {
    const [mine] = await query(
      `SELECT 1 AS ok FROM work_order_assignment WHERE work_order_id = ? AND technician_id = ? AND status IN ('pending','accepted')`,
      [req.params.id, req.user.id]
    );
    if (!mine) return res.status(403).json({ error: 'This work order is not assigned to you.' });
    if (!['in_progress', 'on_hold', 'completed'].includes(status)) {
      return res.status(403).json({ error: 'Technicians can start, pause, or complete a work order.' });
    }
  }
  await query(
    `UPDATE work_order SET status = ?,
        completed_at = CASE WHEN ? IN ('completed','closed') THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
        closed_at    = CASE WHEN ? = 'closed' THEN NOW() ELSE closed_at END
      WHERE work_order_id = ?`,
    [status, status, status, req.params.id]
  );
  res.json({ ok: true });
});

export default router;
