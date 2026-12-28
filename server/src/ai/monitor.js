// Continuous monitoring. Scores every AI-enabled asset whose sensor readings changed since its last result,
// on a timer and shortly after readings arrive. Results are advice only: a person approves every recommendation.
import { pool, query } from '../db.js';
import { publish } from '../live/bus.js';
import { MlError, mlBatch } from './mlClient.js';
import { getCatalog, readingsFromSensors, storeResult } from './store.js';

const status = {
  enabled: false, intervalSec: 60, lastRunAt: null, lastScored: 0, lastAlerts: 0, lastError: null, mlOnline: null,
};
export const monitorStatus = () => ({ ...status });

const lastScoredAt = new Map(); // assetId -> ms, so one asset is not re-scored faster than AI_MIN_INTERVAL_SEC
const gapMs = () => {
  const v = process.env.AI_MIN_INTERVAL_SEC;
  return (v === undefined || v === '' || Number.isNaN(Number(v)) ? 30 : Number(v)) * 1000;
};
export const liveMaxAgeMin = () => Number(process.env.AI_LIVE_MAX_AGE_MIN) || 15;

/**
 * Score the AI-enabled assets of one plant.
 * onlyChanged: skip assets with no new sensor readings since their last result (used by the live monitor).
 */
export async function scanPlant(plantId, { userId = null, onlyChanged = false, maxAgeMin } = {}) {
  const assets = await query(
    `SELECT asset_id, name, ai_equipment_type FROM asset
      WHERE plant_id = ? AND ai_equipment_type IS NOT NULL AND status <> 'decommissioned' ORDER BY name`, [plantId]);
  if (!assets.length) return { scanned: 0, alerts: 0, skipped: [], note: 'No asset has an AI model yet. Edit an asset and choose one.' };

  let hasNew = () => true;
  if (onlyChanged) {
    const newest = await query(
      `SELECT s.asset_id, MAX(r.reading_id) AS id FROM sensor_reading r
         JOIN iot_sensor s ON s.sensor_id = r.sensor_id JOIN asset a ON a.asset_id = s.asset_id
        WHERE a.plant_id = ? GROUP BY s.asset_id`, [plantId]);
    const used = await query(
      `SELECT i.asset_id, MAX(i.latest_reading_id) AS id FROM ai_inference i JOIN asset a ON a.asset_id = i.asset_id
        WHERE a.plant_id = ? GROUP BY i.asset_id`, [plantId]);
    const n = new Map(newest.map((r) => [r.asset_id, Number(r.id)]));
    const u = new Map(used.map((r) => [r.asset_id, Number(r.id || 0)]));
    hasNew = (id) => (n.get(id) || 0) > (u.get(id) || 0) && Date.now() - (lastScoredAt.get(id) || 0) >= gapMs();
  }

  const catalog = await getCatalog();
  const ready = [];
  const skipped = [];
  for (const asset of assets) {
    if (!hasNew(asset.asset_id)) continue;
    const spec = catalog[asset.ai_equipment_type];
    if (!spec) { skipped.push({ asset: asset.name, reason: `No ${asset.ai_equipment_type} model is loaded.` }); continue; }
    const found = await readingsFromSensors(asset.asset_id, spec.features, maxAgeMin);
    if (found.missing.length || found.stale.length) {
      const bad = [...found.missing, ...found.stale];
      skipped.push({ asset: asset.name, reason: `${found.missing.length ? 'Missing' : 'Old'} sensor readings: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}` });
      continue;
    }
    ready.push({ asset, spec, data: found.data, latestReadingId: found.latestReadingId });
  }

  let alerts = 0;
  const scoredIds = [];
  for (let i = 0; i < ready.length; i += 100) {
    const chunk = ready.slice(i, i + 100);
    const results = await mlBatch(chunk.map((c) => ({
      equipment_type: c.asset.ai_equipment_type, equipment_id: `asset-${c.asset.asset_id}`, sensor_data: c.data,
    })));
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (let k = 0; k < chunk.length; k++) {
        const c = chunk[k];
        const stored = await storeResult(conn, {
          asset: c.asset, type: c.asset.ai_equipment_type, source: 'scan', observedAt: null, input: c.data,
          result: results[k], userId, spec: c.spec, latestReadingId: c.latestReadingId,
        });
        if (stored.assessment.alert) alerts += 1;
        scoredIds.push(c.asset.asset_id);
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }
  const now = Date.now();
  scoredIds.forEach((id) => lastScoredAt.set(id, now));
  if (scoredIds.length) publish(plantId, 'inference', { scored: scoredIds.length, alerts, assets: scoredIds });
  return { scanned: ready.length, alerts, skipped };
}

// ---------- the timer ----------
const busy = new Set();
const pending = new Map();
let lastLogged = null;

function record(result, error) {
  status.lastRunAt = new Date().toISOString();
  if (error) {
    const known = error instanceof MlError;
    status.lastError = known ? error.message : `Monitor error: ${error.message}`;
    status.mlOnline = known && error.status === 503 ? false : status.mlOnline;
    if (status.lastError !== lastLogged) { console.warn(`[monitor] ${status.lastError}`); lastLogged = status.lastError; }
    return;
  }
  status.lastError = null; status.mlOnline = true; lastLogged = null;
  status.lastScored = result.scanned; status.lastAlerts = result.alerts;
}

async function runPlant(plantId) {
  if (busy.has(plantId)) return { scanned: 0, alerts: 0 };
  busy.add(plantId);
  try { return await scanPlant(plantId, { onlyChanged: true, maxAgeMin: liveMaxAgeMin() }); }
  finally { busy.delete(plantId); }
}

export function startMonitor() {
  if (process.env.AI_MONITOR === 'off') { status.enabled = false; return; }
  status.enabled = true;
  status.intervalSec = Number(process.env.AI_MONITOR_INTERVAL_SEC) || 60;

  const tick = async () => {
    try {
      const plants = await query('SELECT plant_id FROM plant');
      let scanned = 0; let alerts = 0;
      for (const p of plants) { const r = await runPlant(p.plant_id); scanned += r.scanned; alerts += r.alerts; }
      record({ scanned, alerts });
    } catch (e) { record(null, e); }
  };
  setTimeout(tick, 5000).unref?.();
  setInterval(tick, status.intervalSec * 1000).unref?.();
  console.log(`Live monitor on: checking AI assets every ${status.intervalSec} s and shortly after new readings.`);
}

/** Called after readings arrive: score soon instead of waiting for the next timer tick. */
export function poke(plantId) {
  if (!status.enabled || pending.has(plantId)) return;
  const t = setTimeout(async () => {
    pending.delete(plantId);
    try { record(await runPlant(plantId)); } catch (e) { record(null, e); }
  }, 2000);
  t.unref?.();
  pending.set(plantId, t);
}
