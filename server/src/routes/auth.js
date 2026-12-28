import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';

const router = Router();

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Enter your username and password.' });

  const [user] = await query(
    `SELECT u.user_id, u.full_name, u.username, u.password_hash, u.status, u.plant_id, r.name AS role
       FROM app_user u JOIN role r ON r.role_id = u.role_id
      WHERE u.username = ?`,
    [username]
  );
  const ok = user && user.status === 'active' && (await bcrypt.compare(password, user.password_hash));
  await query(
    `INSERT INTO audit_log (user_id, username_attempted, event_type, outcome, ip_address)
     VALUES (?, ?, 'login', ?, ?)`,
    [user?.user_id ?? null, username, ok ? 'success' : 'failure', req.ip]
  );
  if (!ok) return res.status(401).json({ error: 'Username or password is incorrect.' });
  res.json({ token: signToken(user) });
});

// Who am I, which plant am I looking at, and (platform admins only) which plants exist.
router.get('/me', requireAuth, async (req, res) => {
  const [plant] = await query('SELECT plant_id, name, code FROM plant WHERE plant_id = ?', [req.plantId]);
  const plants = req.superAdmin ? await query('SELECT plant_id, name, code FROM plant ORDER BY name') : [];
  res.json({
    user: { id: req.user.id, name: req.user.name, role: req.user.role, superAdmin: req.superAdmin, plant, plants },
  });
});

export default router;
