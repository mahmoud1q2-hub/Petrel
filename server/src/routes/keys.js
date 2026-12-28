import crypto from 'node:crypto';
import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';
import { hashKey } from './ingest.js';

const router = Router();
router.use(requireAuth, requireRole(...MANAGER_ROLES));

router.get('/', async (req, res) => {
  res.json(await query(
    `SELECT key_id, name, key_prefix, active, created_at, last_used_at FROM ingest_key
      WHERE plant_id = ? ORDER BY key_id DESC`, [req.plantId]));
});

// The key is shown once, here. Only its hash is stored.
router.post('/', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name || name.length > 100) return res.status(400).json({ error: 'Give the key a name (up to 100 characters).' });
  const key = `pk_${crypto.randomBytes(24).toString('hex')}`;
  const r = await query(
    'INSERT INTO ingest_key (plant_id, name, key_prefix, key_hash, created_by) VALUES (?,?,?,?,?)',
    [req.plantId, name, key.slice(0, 11), hashKey(key), req.user.id]);
  res.status(201).json({ key_id: r.insertId, key });
});

router.delete('/:id', async (req, res) => {
  const r = await query('UPDATE ingest_key SET active = 0 WHERE key_id = ? AND plant_id = ?', [req.params.id, req.plantId]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Key not found.' });
  res.json({ ok: true });
});

export default router;
