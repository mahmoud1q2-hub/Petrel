import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool, query } from '../db.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireRole(...MANAGER_ROLES));

const ROLES = ['technician', 'manager', 'admin'];
const AVAILABILITY = ['available', 'busy', 'off_duty', 'on_leave'];

router.get('/', async (req, res) => {
  res.json(await query(
    `SELECT u.user_id, u.full_name, u.username, u.email, u.status, r.name AS role,
            t.specialization, t.availability_status,
            (SELECT COUNT(*) FROM work_order_assignment wa JOIN work_order w ON w.work_order_id = wa.work_order_id
              WHERE wa.technician_id = u.user_id AND wa.status IN ('pending','accepted')
                AND w.status IN ('open','assigned','in_progress','on_hold')) AS active_orders,
            (SELECT COUNT(*) FROM work_order_assignment wa JOIN work_order w ON w.work_order_id = wa.work_order_id
              WHERE wa.technician_id = u.user_id AND w.status IN ('completed','closed')
                AND YEARWEEK(w.completed_at, 1) = YEARWEEK(CURDATE(), 1)) AS completed_this_week
       FROM app_user u
       JOIN role r ON r.role_id = u.role_id
       LEFT JOIN technician t ON t.user_id = u.user_id
      WHERE u.plant_id = ? AND r.name IN ('technician', 'manager', 'admin')
      ORDER BY FIELD(r.name, 'admin', 'manager', 'technician'), u.full_name`, [req.plantId]
  ));
});

router.post('/', async (req, res) => {
  const b = req.body || {};
  const full = String(b.full_name || '').trim();
  const username = String(b.username || '').trim();
  const email = String(b.email || '').trim();
  const password = String(b.password || '');
  const role = b.role || 'technician';
  const availability = b.availability_status || 'available';

  if (!full || !username || !email) return res.status(400).json({ error: 'Enter a name, username and email.' });
  if (!/^[A-Za-z0-9._-]{3,50}$/.test(username)) {
    return res.status(400).json({ error: 'Username must be 3 to 50 letters, numbers, dots, dashes or underscores.' });
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Choose administrator, manager or technician.' });
  if (role === 'admin' && req.user.role !== 'admin') return res.status(403).json({ error: 'Only an administrator can add another administrator.' });
  if (!AVAILABILITY.includes(availability)) return res.status(400).json({ error: 'Availability is not valid.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[r]] = await conn.query('SELECT role_id FROM role WHERE name = ?', [role]);
    if (!r) { await conn.rollback(); return res.status(400).json({ error: `The ${role} role does not exist.` }); }
    const [u] = await conn.query(
      'INSERT INTO app_user (role_id, plant_id, full_name, username, password_hash, email) VALUES (?,?,?,?,?,?)',
      [r.role_id, req.plantId, full, username, await bcrypt.hash(password, 10), email]);
    if (role === 'technician') {
      await conn.query('INSERT INTO technician (user_id, specialization, availability_status) VALUES (?,?,?)',
        [u.insertId, b.specialization || null, availability]);
    }
    await conn.query(
      `INSERT INTO audit_log (user_id, event_type, entity_type, entity_id, outcome, ip_address)
       VALUES (?, 'user_created', 'app_user', ?, 'success', ?)`, [req.user.id, u.insertId, req.ip]);
    await conn.commit();
    res.status(201).json({ user_id: u.insertId });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') {
      const field = /email/i.test(e.sqlMessage || '') ? 'email' : 'username';
      return res.status(409).json({ error: `This ${field} is already used by another person.` });
    }
    throw e;
  } finally {
    conn.release();
  }
});

// Turn an account on or off, or change a technician's availability.
router.patch('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { status, availability_status } = req.body || {};
  const [target] = await query('SELECT r.name AS role FROM app_user u JOIN role r ON r.role_id = u.role_id WHERE u.user_id = ? AND u.plant_id = ?', [id, req.plantId]);
  if (!target) return res.status(404).json({ error: 'Person not found.' });
  if (target.role === 'admin' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only an administrator can change an administrator account.' });
  }
  if (status !== undefined) {
    if (!['active', 'inactive'].includes(status)) return res.status(400).json({ error: 'Status is not valid.' });
    if (id === req.user.id) return res.status(400).json({ error: 'You cannot turn off your own account.' });
    await query('UPDATE app_user SET status = ? WHERE user_id = ?', [status, id]);
  }
  if (availability_status !== undefined) {
    if (!AVAILABILITY.includes(availability_status)) return res.status(400).json({ error: 'Availability is not valid.' });
    await query('UPDATE technician SET availability_status = ? WHERE user_id = ?', [availability_status, id]);
  }
  res.json({ ok: true });
});

export default router;
