import { Router } from 'express';
import { pool, query } from '../db.js';
import { requireAuth, requireRole, MANAGER_ROLES } from '../middleware/auth.js';
import { MlError, mlHealth, mlPredict } from '../ai/mlClient.js';
import { monitorStatus, scanPlant } from '../ai/monitor.js';
import { assess } from '../ai/policy.js';
import { INFO, getCatalog, readingsFromSensors, shapeInput, storeResult, toUtc } from '../ai/store.js';

const router = Router();
router.use(requireAuth);
const managerOnly = requireRole(...MANAGER_ROLES);

// Failures from the ML service become clear API errors instead of crashes.
const guarded = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e instanceof MlError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
};

const equipmentId = (asset) => `asset-${asset.asset_id}`; // unique across plants because asset_id is global

async function findAsset(req, id) {
  const [asset] = await query(
    'SELECT asset_id, name, ai_equipment_type FROM asset WHERE asset_id = ? AND plant_id = ?', [id, req.plantId]);
  return asset;
}

// ---- is the AI service up, and which models does it run ----
router.get('/status', async (_req, res) => {
  try {
    const [health, catalog] = await Promise.all([mlHealth(), getCatalog(true)]);
    res.json({
      online: true, pump_candidate: Boolean(health.pump_candidate),
      models: Object.entries(catalog).map(([key, spec]) => ({
        key, version: spec.version, trained_at: spec.trained_at, estimator: spec.estimator,
        features: spec.features, info: INFO[key],
      })),
    });
  } catch (e) {
    if (e instanceof MlError) {
      return res.json({ online: false, reason: e.message, models: Object.keys(INFO).map((key) => ({ key, features: [], info: INFO[key] })) });
    }
    throw e;
  }
});

// ---- one prediction for one asset ----
router.post('/predict', managerOnly, guarded(async (req, res) => {
  const { asset_id, source = 'manual', sensor_data, observed_at, save = true } = req.body || {};
  const asset = await findAsset(req, asset_id);
  if (!asset) return res.status(404).json({ error: 'Asset not found.' });
  const type = asset.ai_equipment_type;
  if (!type) return res.status(400).json({ error: 'Choose an AI model for this asset first (edit the asset).' });
  if (!['manual', 'sensors'].includes(source)) return res.status(400).json({ error: 'Source is not valid.' });

  const spec = (await getCatalog())[type];
  if (!spec) return res.status(503).json({ error: `The AI service has no ${type} model loaded.` });

  let data;
  let ignored = [];
  let latestReadingId = null;
  if (source === 'sensors') {
    const found = await readingsFromSensors(asset.asset_id, spec.features);
    if (found.missing.length || found.stale.length) {
      return res.status(422).json({
        error: found.missing.length
          ? `This asset has no sensor named like ${found.missing.length} of the model's ${spec.features.length} inputs.`
          : `Some sensor readings are older than ${found.maxAgeMin} minutes.`,
        missing: found.missing, stale: found.stale,
      });
    }
    data = found.data;
    latestReadingId = found.latestReadingId;
  } else {
    const shaped = shapeInput(spec.features, sensor_data);
    if (shaped.error) return res.status(422).json({ error: shaped.error });
    if (shaped.missing?.length || shaped.invalid?.length) {
      return res.status(422).json({
        error: 'Every input needs a real number. Missing values are never replaced with zeros.',
        missing: shaped.missing, invalid: shaped.invalid,
      });
    }
    data = shaped.data;
    ignored = shaped.ignored;
  }

  let observed = null;
  if (observed_at) {
    observed = toUtc(observed_at);
    if (!observed) return res.status(422).json({ error: 'The observed time is not a valid date.' });
  }

  const result = await mlPredict({
    equipment_type: type, equipment_id: equipmentId(asset), sensor_data: data, ...(observed ? { observed_at: observed } : {}),
  });
  const assessment = assess(type, result);
  if (!save) return res.json({ saved: false, result, assessment, ignored });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const stored = await storeResult(conn, { asset, type, source, observedAt: observed, input: data, result, userId: req.user.id, spec, latestReadingId });
    await conn.commit();
    res.status(201).json({ saved: true, result, ignored, ...stored });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}));

// ---- "Run AI scan": score every AI asset now (the live monitor does this automatically when readings change) ----
router.post('/scan', managerOnly, guarded(async (req, res) => {
  res.json(await scanPlant(req.plantId, { userId: req.user.id }));
}));

// ---- what the live monitor is doing ----
router.get('/monitor', (_req, res) => res.json(monitorStatus()));

// ---- history of results (newest first) ----
router.get('/inferences', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const params = [req.plantId];
  let extra = '';
  if (req.query.asset_id) { extra = 'AND i.asset_id = ?'; params.push(Number(req.query.asset_id)); }
  const rows = await query(
    `SELECT i.inference_id, i.asset_id, a.name AS asset, i.equipment_type, i.source, i.received_at, i.model_version,
            i.output_json, rs.severity, m.model_name
       FROM ai_inference i
       JOIN asset a ON a.asset_id = i.asset_id
       JOIN ai_model m ON m.model_id = i.model_id
       LEFT JOIN risk_score rs ON rs.risk_id = i.risk_id
      WHERE a.plant_id = ? ${extra}
      ORDER BY i.inference_id DESC LIMIT ?`, [...params, limit]);
  res.json(rows.map(({ output_json, ...r }) => {
    const out = typeof output_json === 'string' ? JSON.parse(output_json) : output_json;
    const a = assess(r.equipment_type, out);
    return { ...r, summary: a.summary, score: a.score, alert: a.alert, action: a.action };
  }));
});

export default router;
