import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireRole(...MANAGER_ROLES));

router.get('/summary', async (req, res) => {
  const P = [req.plantId];
  const [assetsByStatus, ordersByStatus, [lowStock]] = await Promise.all([
    query('SELECT status, COUNT(*) AS count FROM asset WHERE plant_id = ? GROUP BY status', P),
    query('SELECT w.status, COUNT(*) AS count FROM work_order w JOIN asset a ON a.asset_id = w.asset_id WHERE a.plant_id = ? GROUP BY w.status', P),
    query(`SELECT COUNT(*) AS count FROM inventory i JOIN spare_part p ON p.part_id = i.part_id
            WHERE p.plant_id = ? AND i.current_stock <= i.reorder_point`, P),
  ]);
  res.json({ assetsByStatus, ordersByStatus, lowStockItems: lowStock.count });
});

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const EXPORTS = {
  assets: {
    file: 'assets.csv',
    sql: `SELECT a.name, a.category, f.family_name AS family, a.qr_code, a.status, a.install_date, a.location,
                 a.operational_hours, a.manufacturer, a.model, a.serial_number
            FROM asset a LEFT JOIN asset_family f ON f.family_id = a.family_id WHERE a.plant_id = ? ORDER BY a.name`,
  },
  'work-orders': {
    file: 'work-orders.csv',
    sql: `SELECT w.work_order_id, w.title, a.name AS asset, w.priority, w.status, w.due_date, w.created_at, w.completed_at
            FROM work_order w JOIN asset a ON a.asset_id = w.asset_id WHERE a.plant_id = ? ORDER BY w.created_at DESC`,
  },
};

router.get('/export/:type', async (req, res) => {
  const def = EXPORTS[req.params.type];
  if (!def) return res.status(404).json({ error: 'Unknown report.' });
  const rows = await query(def.sql, [req.plantId]);
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(','))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${def.file}"`);
  res.send('\uFEFF' + csv); // BOM so Excel reads Arabic text correctly
});

export default router;
