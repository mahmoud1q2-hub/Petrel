// Devices and gateways send sensor readings here with an API key (header X-Api-Key). No user login is involved.
import crypto from 'node:crypto';
import { Router } from 'express';
import { pool, query } from '../db.js';
import { poke } from '../ai/monitor.js';
import { publish } from '../live/bus.js';
import { breach, decide } from '../live/thresholds.js';

const router = Router();
export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');

async function requireKey(req, res, next) {
  const raw = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!raw || !String(raw).startsWith('pk_')) return res.status(401).json({ error: 'Send your API key in the X-Api-Key header.' });
  const [row] = await query('SELECT key_id, plant_id FROM ingest_key WHERE key_hash = ? AND active = 1', [hashKey(String(raw))]);
  if (!row) return res.status(401).json({ error: 'The API key is not valid or was revoked.' });
  req.plantId = row.plant_id;
  query('UPDATE ingest_key SET last_used_at = NOW() WHERE key_id = ?', [row.key_id]).catch(() => {});
  next();
}
router.use(requireKey);

const p2 = (n) => String(n).padStart(2, '0');
const localStamp = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

// The sensors this key may write to (handy when setting up a gateway).
router.get('/devices', async (req, res) => {
  res.json(await query(
    `SELECT s.device_code, s.sensor_type, s.unit, a.name AS asset, a.qr_code,
            t.warning_low, t.warning_high, t.critical_low, t.critical_high
       FROM iot_sensor s JOIN asset a ON a.asset_id = s.asset_id
       LEFT JOIN sensor_threshold t ON t.sensor_id = s.sensor_id
      WHERE a.plant_id = ? AND s.status = 'active' AND a.status <> 'decommissioned'
      ORDER BY a.name, s.sensor_type LIMIT 5000`, [req.plantId]));
});

/**
 * Body: { readings: [{ device_code, value, recorded_at? } | { asset_qr, sensor_type, value, recorded_at? }] }
 * A sensor is found by device_code, or by the asset's QR code and the sensor type (created on first use).
 * Each reading is checked against the sensor's limits: an alert opens when a limit is crossed
 * and resolves by itself when the value is back inside the limits.
 */
router.post('/readings', async (req, res) => {
  const list = req.body?.readings;
  if (!Array.isArray(list) || !list.length) return res.status(400).json({ error: 'Send { "readings": [ ... ] }.' });
  if (list.length > 500) return res.status(413).json({ error: 'Send at most 500 readings per request.' });

  const [{ n: dbNow }] = await query('SELECT NOW() AS n');
  const jsNow = Date.now();
  const delta = new Date(dbNow.replace(' ', 'T')).getTime() - jsNow; // database clock minus this server's clock
  const stamp = (ms) => localStamp(new Date(ms + delta));

  const rejected = [];
  const items = [];
  list.forEach((r, index) => {
    const value = num(r?.value);
    if (!Number.isFinite(value) || Math.abs(value) >= 1e9) return rejected.push({ index, reason: 'value must be a number' });
    let at = null;
    if (r.recorded_at) {
      at = Date.parse(r.recorded_at);
      if (!Number.isFinite(at)) return rejected.push({ index, reason: 'recorded_at is not a valid time' });
      if (at > jsNow + 5 * 60000 || at < jsNow - 7 * 86400000) return rejected.push({ index, reason: 'recorded_at must be within the last 7 days and not in the future' });
    }
    const code = typeof r.device_code === 'string' ? r.device_code.trim() : '';
    const qr = typeof r.asset_qr === 'string' ? r.asset_qr.trim() : '';
    const type = typeof r.sensor_type === 'string' ? r.sensor_type.trim() : '';
    if (!code && !(qr && type)) return rejected.push({ index, reason: 'send device_code, or asset_qr with sensor_type' });
    items.push({ index, value, at, code, qr, type });
  });

  // ---- find the sensors ----
  const byCode = new Map();
  const codes = [...new Set(items.filter((x) => x.code).map((x) => x.code))];
  if (codes.length) {
    const rows = await query(
      `SELECT s.sensor_id, s.device_code, s.asset_id FROM iot_sensor s JOIN asset a ON a.asset_id = s.asset_id
        WHERE a.plant_id = ? AND s.status = 'active' AND s.device_code IN (?)`, [req.plantId, codes]);
    rows.forEach((r) => byCode.set(r.device_code, r));
  }
  const assetByQr = new Map();
  const bySensorKey = new Map();
  const qrs = [...new Set(items.filter((x) => !x.code).map((x) => x.qr.toLowerCase()))];
  if (qrs.length) {
    const assets = await query(`SELECT asset_id, qr_code FROM asset WHERE plant_id = ? AND status <> 'decommissioned' AND LOWER(qr_code) IN (?)`, [req.plantId, qrs]);
    assets.forEach((a) => assetByQr.set(a.qr_code.toLowerCase(), a));
    if (assets.length) {
      const sensors = await query(`SELECT sensor_id, asset_id, sensor_type FROM iot_sensor WHERE status = 'active' AND asset_id IN (?)`, [assets.map((a) => a.asset_id)]);
      sensors.forEach((s) => bySensorKey.set(`${s.asset_id}|${s.sensor_type.toLowerCase()}`, s));
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // sensors that do not exist yet are created from the asset's QR code and the sensor type
    for (const it of items) {
      if (it.code) { it.sensor = byCode.get(it.code); continue; }
      const asset = assetByQr.get(it.qr.toLowerCase());
      if (!asset) continue;
      const key = `${asset.asset_id}|${it.type.toLowerCase()}`;
      if (!bySensorKey.has(key)) {
        const code = `${asset.qr_code}-${it.type}`.slice(0, 100);
        try {
          const [r] = await conn.query(`INSERT INTO iot_sensor (asset_id, device_code, sensor_type, status) VALUES (?,?,?, 'active')`, [asset.asset_id, code, it.type.slice(0, 50)]);
          bySensorKey.set(key, { sensor_id: r.insertId, asset_id: asset.asset_id, sensor_type: it.type });
        } catch (e) {
          if (e.code !== 'ER_DUP_ENTRY') throw e;
          const [[hit]] = await conn.query(`SELECT sensor_id, asset_id, sensor_type FROM iot_sensor WHERE device_code = ? AND asset_id = ?`, [code, asset.asset_id]);
          if (hit) bySensorKey.set(key, hit);
        }
      }
      it.sensor = bySensorKey.get(key);
    }
    const known = items.filter((it) => {
      if (it.sensor) return true;
      rejected.push({ index: it.index, reason: it.code ? 'unknown device_code' : 'unknown asset_qr' });
      return false;
    });

    // limits and alerts already open on these sensors
    const ids = [...new Set(known.map((it) => it.sensor.sensor_id))];
    const limits = new Map();
    const state = new Map();
    if (ids.length) {
      const [ths] = await conn.query('SELECT * FROM sensor_threshold WHERE sensor_id IN (?)', [ids]);
      ths.forEach((t) => limits.set(t.sensor_id, t));
      const [open] = await conn.query(
        `SELECT r.sensor_id, al.alert_level FROM sensor_alert al JOIN sensor_reading r ON r.reading_id = al.reading_id
          WHERE r.sensor_id IN (?) AND al.status IN ('open','acknowledged')`, [ids]);
      open.forEach((o) => {
        const s = state.get(o.sensor_id) || { critical: false, warning: false };
        s[o.alert_level] = true;
        state.set(o.sensor_id, s);
      });
    }

    const bulk = [];
    const newAlerts = [];
    let resolved = 0;
    const assets = new Set();
    for (const it of known) {
      const id = it.sensor.sensor_id;
      const st = state.get(id) || { critical: false, warning: false };
      state.set(id, st);
      const d = decide(st, breach(limits.get(id), it.value));
      const when = it.at === null ? dbNow : stamp(it.at);
      assets.add(it.sensor.asset_id);

      if (d.open) {
        const [ins] = await conn.query('INSERT INTO sensor_reading (sensor_id, `value`, recorded_at) VALUES (?,?,?)', [id, it.value, when]);
        await conn.query(
          `INSERT INTO sensor_alert (reading_id, alert_level, breach_direction, threshold_value, status) VALUES (?,?,?,?, 'open')`,
          [ins.insertId, d.open.level, d.open.direction, d.open.limit]);
        st[d.open.level] = true;
        newAlerts.push({ asset_id: it.sensor.asset_id, sensor_type: it.sensor.sensor_type, level: d.open.level, value: it.value });
      } else {
        bulk.push([id, it.value, when]);
      }
      if (d.resolve) {
        const [r] = await conn.query(
          `UPDATE sensor_alert al JOIN sensor_reading r ON r.reading_id = al.reading_id
              SET al.status = 'resolved' WHERE r.sensor_id = ? AND al.status IN ('open','acknowledged')`, [id]);
        resolved += r.affectedRows;
        st.critical = false; st.warning = false;
      }
    }
    if (bulk.length) await conn.query('INSERT INTO sensor_reading (sensor_id, `value`, recorded_at) VALUES ?', [bulk]);
    await conn.commit();

    if (known.length) {
      publish(req.plantId, 'readings', { count: known.length, assets: [...assets] });
      newAlerts.forEach((a) => publish(req.plantId, 'alert', a));
      poke(req.plantId);
    }
    res.json({ accepted: known.length, rejected, alerts_opened: newAlerts.length, alerts_resolved: resolved });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
});

export default router;
