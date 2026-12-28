import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireSuperAdmin } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireSuperAdmin);

router.get('/', async (_req, res) => {
  res.json(await query(
    `SELECT p.plant_id, p.name, p.code, p.created_at,
            (SELECT COUNT(*) FROM asset a WHERE a.plant_id = p.plant_id) AS assets,
            (SELECT COUNT(*) FROM app_user u WHERE u.plant_id = p.plant_id AND u.status = 'active') AS people
       FROM plant p ORDER BY p.name`
  ));
});

router.post('/', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!name || !code) return res.status(400).json({ error: 'Enter a plant name and a short code.' });
  if (!/^[A-Z0-9_-]{2,30}$/.test(code)) return res.status(400).json({ error: 'The code must be 2 to 30 letters, numbers, dashes or underscores.' });
  try {
    const r = await query('INSERT INTO plant (name, code) VALUES (?,?)', [name, code]);
    res.status(201).json({ plant_id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A plant with this name or code already exists.' });
    throw e;
  }
});

export default router;
