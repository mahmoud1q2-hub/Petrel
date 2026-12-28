import { Router } from 'express';
import multer from 'multer';
import { pool, query } from '../db.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';
import { STATUSES, parseSheet, validateRecords, buildTemplate } from '../utils/assetImporter.js';

const router = Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const managerOnly = requireRole(...MANAGER_ROLES);

const ASSET_SELECT = `
  SELECT a.asset_id, a.name, a.category, a.family_id, f.family_name, a.qr_code, a.status,
         a.install_date, a.location, a.operational_hours, a.manufacturer, a.model, a.serial_number, a.ai_equipment_type,
         (SELECT h.health_score FROM asset_health h WHERE h.asset_id = a.asset_id
           ORDER BY h.recorded_at DESC, h.health_id DESC LIMIT 1) AS health_score
    FROM asset a LEFT JOIN asset_family f ON f.family_id = a.family_id`;

// qrCodes = QR codes of this plant's assets. otherQr = codes used by other plants (never matched or updated).
async function loadExisting(conn, plantId) {
  const [qr] = await conn.query('SELECT qr_code, plant_id FROM asset WHERE qr_code IS NOT NULL');
  const [fam] = await conn.query('SELECT family_id, family_name FROM asset_family');
  return {
    qrCodes: new Set(qr.filter((r) => r.plant_id === plantId).map((r) => r.qr_code.toLowerCase())),
    otherQr: new Set(qr.filter((r) => r.plant_id !== plantId).map((r) => r.qr_code.toLowerCase())),
    families: new Map(fam.map((f) => [f.family_name.toLowerCase(), f.family_id])),
  };
}

// ---------- list / families ----------
router.get('/', async (req, res) => {
  const { search = '', status = '', family = '', page = 1, pageSize = 20 } = req.query;
  const where = ['a.plant_id = ?'];
  const params = [req.plantId];
  if (search) {
    where.push('(a.name LIKE ? OR a.qr_code LIKE ? OR a.location LIKE ? OR a.serial_number LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }
  if (STATUSES.includes(status)) { where.push('a.status = ?'); params.push(status); }
  if (family) { where.push('a.family_id = ?'); params.push(Number(family)); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * limit;

  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM asset a ${clause}`, params);
  const items = await query(`${ASSET_SELECT} ${clause} ORDER BY a.name LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json({ items, total, page: Number(page) || 1, pageSize: limit });
});

router.get('/families', async (_req, res) => {
  res.json(await query('SELECT family_id, family_name FROM asset_family ORDER BY family_name'));
});

// ---------- bulk import ----------
router.get('/import/template', managerOnly, async (_req, res) => {
  const fams = await query('SELECT family_name FROM asset_family ORDER BY family_name');
  const buf = buildTemplate(fams.map((f) => f.family_name));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="petrel-assets-template.xlsx"');
  res.send(buf);
});

// Step 1: read the file and report what would happen. Nothing is saved.
router.post('/import/preview', managerOnly, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose an Excel or CSV file to upload.' });
  try {
    const { records, unknownColumns } = parseSheet(req.file.buffer);
    if (!records.length) return res.status(400).json({ error: 'The file has no rows below the header.' });
    const mode = req.body.mode === 'update' ? 'update' : 'skip';
    const createFamilies = req.body.createFamilies !== 'false';
    const result = validateRecords(records, await loadExisting(pool, req.plantId), { mode, createFamilies });
    res.json({ ...result, unknownColumns, fileName: req.file.originalname });
  } catch (err) {
    res.status(400).json({ error: err.message || 'This file could not be read.' });
  }
});

// Step 2: save the valid rows in one transaction. Invalid rows are never saved.
router.post('/import/commit', managerOnly, async (req, res) => {
  const { rows = [], mode = 'skip', createFamilies = true } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'There are no rows to import.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const existing = await loadExisting(conn, req.plantId);
    const records = rows.map((r) => ({ ...r.data, _row: r.row }));
    const { rows: checked, summary } = validateRecords(records, existing, {
      mode: mode === 'update' ? 'update' : 'skip',
      createFamilies,
    });
    if (summary.error) {
      await conn.rollback();
      return res.status(422).json({ error: 'Some rows are not valid. Preview the file again.', summary });
    }

    for (const name of summary.newFamilies) {
      const [r] = await conn.query('INSERT INTO asset_family (family_name) VALUES (?)', [name]);
      existing.families.set(name.toLowerCase(), r.insertId);
    }
    const familyId = (name) => (name ? existing.families.get(name.toLowerCase()) ?? null : null);
    const cols = ['name', 'category', 'family_id', 'qr_code', 'status', 'install_date', 'location',
      'operational_hours', 'manufacturer', 'model', 'serial_number', 'ai_equipment_type', 'registered_by', 'plant_id'];
    const toValues = (d) => [d.name, d.category, familyId(d.family), d.qr_code, d.status, d.install_date,
      d.location, d.operational_hours, d.manufacturer, d.model, d.serial_number, d.ai_equipment_type, req.user.id, req.plantId];

    const inserts = checked.filter((r) => r.action === 'insert');
    for (let i = 0; i < inserts.length; i += 500) {
      const batch = inserts.slice(i, i + 500).map((r) => toValues(r.data));
      await conn.query(`INSERT INTO asset (${cols.join(',')}) VALUES ?`, [batch]);
    }
    for (const r of checked.filter((x) => x.action === 'update')) {
      const v = toValues(r.data);
      await conn.query(
        `UPDATE asset SET name=?, category=?, family_id=?, status=?, install_date=?, location=?,
                operational_hours=?, manufacturer=?, model=?, serial_number=?, ai_equipment_type=COALESCE(?, ai_equipment_type)
          WHERE qr_code = ? AND plant_id = ?`,
        [v[0], v[1], v[2], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], r.data.qr_code, req.plantId]
      );
    }
    await conn.query(
      `INSERT INTO audit_log (user_id, event_type, entity_type, outcome, details, ip_address)
       VALUES (?, 'asset_bulk_import', 'asset', 'success', ?, ?)`,
      [req.user.id, JSON.stringify({ inserted: summary.insert, updated: summary.update, skipped: summary.skip }), req.ip]
    );
    await conn.commit();
    res.json({ inserted: summary.insert, updated: summary.update, skipped: summary.skip, familiesCreated: summary.newFamilies.length });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ error: 'The import failed and nothing was saved.' });
  } finally {
    conn.release();
  }
});

// ---------- single asset CRUD ----------
router.get('/:id', async (req, res) => {
  const [asset] = await query(`${ASSET_SELECT} WHERE a.asset_id = ? AND a.plant_id = ?`, [req.params.id, req.plantId]);
  if (!asset) return res.status(404).json({ error: 'Asset not found.' });
  const workOrders = await query(
    'SELECT work_order_id, title, priority, status, due_date FROM work_order WHERE asset_id = ? ORDER BY created_at DESC LIMIT 10',
    [req.params.id]
  );
  res.json({ ...asset, workOrders });
});

function readBody(body) {
  const b = body || {};
  if (!b.name || !String(b.name).trim()) return { error: 'Name is required.' };
  if (b.status && !STATUSES.includes(b.status)) return { error: 'Status is not valid.' };
  if (b.ai_equipment_type && !['engine', 'pump', 'compressor'].includes(b.ai_equipment_type)) return { error: 'AI model is not valid.' };
  const hours = Number(b.operational_hours ?? 0);
  if (!Number.isFinite(hours) || hours < 0) return { error: 'Operational hours must be 0 or more.' };
  return {
    value: [String(b.name).trim(), b.category || null, b.family_id || null, b.qr_code || null,
      b.status || 'operational', b.install_date || null, b.location || null, hours,
      b.manufacturer || null, b.model || null, b.serial_number || null, b.ai_equipment_type || null],
  };
}

router.post('/', managerOnly, async (req, res) => {
  const { error, value } = readBody(req.body);
  if (error) return res.status(400).json({ error });
  try {
    const r = await query(
      `INSERT INTO asset (name, category, family_id, qr_code, status, install_date, location,
                          operational_hours, manufacturer, model, serial_number, ai_equipment_type, registered_by, plant_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [...value, req.user.id, req.plantId]);
    res.status(201).json({ asset_id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This QR code is already used by another asset.' });
    throw e;
  }
});

router.put('/:id', managerOnly, async (req, res) => {
  const { error, value } = readBody(req.body);
  if (error) return res.status(400).json({ error });
  try {
    const r = await query(
      `UPDATE asset SET name=?, category=?, family_id=?, qr_code=?, status=?, install_date=?, location=?,
              operational_hours=?, manufacturer=?, model=?, serial_number=?, ai_equipment_type=? WHERE asset_id=? AND plant_id=?`,
      [...value, req.params.id, req.plantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Asset not found.' });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This QR code is already used by another asset.' });
    throw e;
  }
});

router.delete('/:id', managerOnly, async (req, res) => {
  try {
    const r = await query('DELETE FROM asset WHERE asset_id = ? AND plant_id = ?', [req.params.id, req.plantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Asset not found.' });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ error: 'This asset has work orders. Set its status to decommissioned instead.' });
    }
    throw e;
  }
});

export default router;
