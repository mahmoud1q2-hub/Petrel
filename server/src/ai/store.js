import fs from 'node:fs';
import { query } from '../db.js';
import { mlModels } from './mlClient.js';
import { assess, PRIORITY_RANK } from './policy.js';

export const INFO = JSON.parse(fs.readFileSync(new URL('./model-info.json', import.meta.url), 'utf8'));
export const TYPES = ['engine', 'pump', 'compressor'];

// ---------- model catalogue from the ML service (cached for a minute) ----------
let cache = { at: 0, data: null };
export async function getCatalog(force = false) {
  if (!force && cache.data && Date.now() - cache.at < 60000) return cache.data;
  cache = { at: Date.now(), data: await mlModels() };
  return cache.data;
}

// ---------- register the model in ai_model so every result points to the exact version ----------
const NAME = { engine: 'Engine failure predictor', pump: 'Pump fault stage classifier', compressor: 'Compressor anomaly detector' };
const KIND = { engine: 'failure_prediction', pump: 'failure_prediction', compressor: 'risk_scoring' };
const TARGET = { engine: 'P(failure within 30 cycles)', pump: 'Fault stage 0 (healthy) to 4 (critical)', compressor: 'Anomaly versus normal operation' };
const ACCURACY = { engine: INFO.engine.metrics['Test accuracy'], pump: INFO.pump.metrics['Test accuracy'], compressor: null };

export async function ensureModel(conn, type, spec) {
  const version = spec.version.slice(0, 16);
  const find = async () => (await conn.query('SELECT model_id FROM ai_model WHERE model_name = ? AND version = ?', [NAME[type], version]))[0][0];
  const hit = await find();
  if (hit) return hit.model_id;
  try {
    const acc = ACCURACY[type] == null ? null : Math.round(ACCURACY[type] * 10000) / 10000;
    const [r] = await conn.query(
      `INSERT INTO ai_model (model_name, model_type, algorithm, version, accuracy, status, trained_date, deployed_at, target_definition)
       VALUES (?,?,?,?,?, 'active', ?, NOW(), ?)`,
      [NAME[type], KIND[type], spec.estimator, version, acc, String(spec.trained_at).slice(0, 10), TARGET[type]]);
    await conn.query(`UPDATE ai_model SET status = 'retired' WHERE model_name = ? AND model_id <> ? AND status = 'active'`, [NAME[type], r.insertId]);
    return r.insertId;
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return (await find()).model_id;
    throw e;
  }
}

// ---------- readings ----------
const toNumber = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

/** Turn user input (object by name, or array in feature order) into exactly the model's features. */
export function shapeInput(features, input) {
  if (input === null || typeof input !== 'object') return { error: 'Send the readings as an object of feature names or an array of values.' };
  let source = input;
  if (Array.isArray(input)) {
    if (input.length !== features.length) return { error: `This model needs ${features.length} values in order, but ${input.length} were sent.` };
    source = Object.fromEntries(features.map((f, i) => [f, input[i]]));
  }
  const lower = new Map(Object.entries(source).map(([k, v]) => [k.trim().toLowerCase(), v]));
  const data = {};
  const missing = [];
  const invalid = [];
  for (const f of features) {
    const raw = lower.get(f.toLowerCase());
    if (raw === undefined || raw === null || raw === '') { missing.push(f); continue; }
    const n = toNumber(raw);
    if (!Number.isFinite(n)) invalid.push(f); else data[f] = n;
  }
  const known = new Set(features.map((f) => f.toLowerCase()));
  const ignored = [...lower.keys()].filter((k) => !known.has(k));
  if (missing.length || invalid.length) return { missing, invalid, ignored };
  return { data, ignored };
}

/** Latest reading of every sensor whose sensor_type matches a model feature name. */
export async function readingsFromSensors(assetId, features, maxAgeMin = Number(process.env.AI_MAX_READING_AGE_MIN) || 1440) {
  const rows = await query(
    `SELECT s.sensor_type, r.reading_id, r.\`value\` AS value, TIMESTAMPDIFF(MINUTE, r.recorded_at, NOW()) AS age_min
       FROM iot_sensor s JOIN sensor_reading r ON r.sensor_id = s.sensor_id
      WHERE s.asset_id = ? AND s.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM sensor_reading r2 WHERE r2.sensor_id = r.sensor_id
              AND (r2.recorded_at > r.recorded_at OR (r2.recorded_at = r.recorded_at AND r2.reading_id > r.reading_id)))`,
    [assetId]);
  const best = new Map();
  for (const r of rows) {
    const k = r.sensor_type.toLowerCase();
    if (!best.has(k) || r.age_min < best.get(k).age_min) best.set(k, r);
  }
  const data = {}; const missing = []; const stale = [];
  let latestReadingId = 0;
  for (const f of features) {
    const hit = best.get(f.toLowerCase());
    if (!hit) missing.push(f);
    else if (hit.age_min > maxAgeMin) stale.push(f);
    else { data[f] = Number(hit.value); latestReadingId = Math.max(latestReadingId, Number(hit.reading_id)); }
  }
  return { data, missing, stale, maxAgeMin, latestReadingId: latestReadingId || null };
}

export function toUtc(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

// ---------- save a result (call inside a transaction) ----------
export async function storeResult(conn, { asset, type, source, observedAt, input, result, userId, spec, latestReadingId = null }) {
  const modelId = await ensureModel(conn, type, spec);
  const a = assess(type, result);

  let predictionId = null;
  if (type === 'engine') { // only the engine model outputs a real probability
    const [fp] = await conn.query(
      `INSERT INTO failure_prediction (asset_id, model_id, failure_probability, warning_level, predicted_condition, predicted_fault_type)
       VALUES (?,?,?,?,?,?)`, [asset.asset_id, modelId, a.probability, a.severity, a.condition || null, a.faultType]);
    predictionId = fp.insertId;
  }
  const [rs] = await conn.query(
    'INSERT INTO risk_score (asset_id, failure_prediction_id, model_id, score, severity) VALUES (?,?,?,?,?)',
    [asset.asset_id, predictionId, modelId, a.score, a.severity]);

  let recommendationId = null;
  let reused = false;
  if (a.alert) {
    // One open recommendation per asset: do not stack a new one on top of an equal or stronger pending one.
    const [[open]] = await conn.query(
      `SELECT mr.recommendation_id FROM maintenance_recommendation mr JOIN risk_score r ON r.risk_id = mr.risk_id
        WHERE r.asset_id = ? AND mr.status = 'pending' AND FIELD(mr.priority, ${PRIORITY_RANK.map(() => '?').join(',')}) >= ?
        LIMIT 1`,
      [asset.asset_id, ...PRIORITY_RANK, PRIORITY_RANK.indexOf(a.priority) + 1]);
    if (open) { recommendationId = open.recommendation_id; reused = true; }
    else {
      const [mr] = await conn.query('INSERT INTO maintenance_recommendation (risk_id, recommended_action, priority) VALUES (?,?,?)',
        [rs.insertId, a.action, a.priority]);
      recommendationId = mr.insertId;
    }
  }

  const [inf] = await conn.query(
    `INSERT INTO ai_inference (asset_id, model_id, equipment_type, source, observed_at, received_at, model_version,
                               input_json, output_json, risk_id, requested_by, latest_reading_id)
     VALUES (?,?,?,?,?, UTC_TIMESTAMP(), ?,?,?,?,?,?)`,
    [asset.asset_id, modelId, type, source, observedAt ? observedAt.slice(0, 19).replace('T', ' ') : null,
     result.model_version || spec.version, JSON.stringify(input), JSON.stringify(result), rs.insertId, userId ?? null, latestReadingId]);

  return { inference_id: inf.insertId, risk_id: rs.insertId, recommendation_id: recommendationId, recommendation_reused: reused, assessment: a };
}
