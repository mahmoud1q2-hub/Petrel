// Pretends to be a gateway: sends realistic readings to Petrel every few seconds through the public ingest API,
// so the live dashboard, alerts and AI monitor can be tried without real hardware.
//   npm run simulate                       (uses the first plant)
//   npm run simulate -- --plant=NORTH --interval=3 --base=http://localhost:4000
// Stop with Ctrl+C. Sensors with limits sometimes drift above them, so you will see alerts open and clear.
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pool } from '../src/db.js';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};
const interval = Math.max(1, Number(arg('interval', 5)));
const base = arg('base', `http://localhost:${process.env.PORT || 4000}`);
const keyFile = new URL('../.sim-key', import.meta.url);
const sha = (k) => crypto.createHash('sha256').update(k).digest('hex');

async function ensureKey() {
  let key = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8').trim() : '';
  if (key) {
    const [[row]] = await pool.query('SELECT key_id FROM ingest_key WHERE key_hash = ? AND active = 1', [sha(key)]);
    if (row) return key;
  }
  const code = arg('plant', null);
  const [[plant]] = code
    ? await pool.query('SELECT plant_id, name FROM plant WHERE code = ?', [code.toUpperCase()])
    : await pool.query('SELECT plant_id, name FROM plant ORDER BY plant_id LIMIT 1');
  if (!plant) throw new Error('No such plant. Create one first.');
  key = `pk_${crypto.randomBytes(24).toString('hex')}`;
  await pool.query('INSERT INTO ingest_key (plant_id, name, key_prefix, key_hash) VALUES (?,?,?,?)', [plant.plant_id, 'Simulator', key.slice(0, 11), sha(key)]);
  fs.writeFileSync(keyFile, key);
  console.log(`Created an API key named "Simulator" for ${plant.name}.`);
  return key;
}

const key = await ensureKey();
await pool.end();

async function api(path, body) {
  const res = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

const n = (x) => (x === null || x === undefined ? null : Number(x));
const state = new Map(); // device_code -> { base, amp, warn, crit, left, peak }
function track(d) {
  if (state.has(d.device_code)) return;
  const wl = n(d.warning_low), wh = n(d.warning_high), ch = n(d.critical_high);
  const level = wl !== null && wh !== null ? (wl + wh) / 2 : wh !== null ? wh * 0.55 : ch !== null ? ch * 0.5 : 1;
  state.set(d.device_code, { base: level, amp: Math.abs(level) * 0.03 || 0.03, wh, ch, left: 0, peak: 0 });
}

function next(d) {
  const s = state.get(d.device_code);
  if (s.left === 0 && s.wh !== null && Math.random() < 0.012) {
    s.left = 8 + Math.floor(Math.random() * 7);
    s.peak = s.ch !== null && Math.random() < 0.35 ? s.ch * 1.05 : s.wh * 1.05;
  }
  const noise = (Math.random() * 2 - 1) * s.amp;
  if (s.left > 0) { s.left -= 1; return Math.round((s.peak + noise) * 10000) / 10000; }
  return Math.round((s.base + noise) * 10000) / 10000;
}

let devices = [];
let tick = 0;
async function step() {
  if (tick % 12 === 0) { devices = await api('/api/ingest/devices'); devices.forEach(track); }
  tick += 1;
  if (!devices.length) { console.log('No sensors yet. Add sensors (run the demo data or the AI test SQL) and try again.'); return; }
  let opened = 0; let resolved = 0; let accepted = 0;
  for (let i = 0; i < devices.length; i += 500) {
    const r = await api('/api/ingest/readings', { readings: devices.slice(i, i + 500).map((d) => ({ device_code: d.device_code, value: next(d) })) });
    opened += r.alerts_opened; resolved += r.alerts_resolved; accepted += r.accepted;
  }
  console.log(`[${new Date().toLocaleTimeString()}] sent ${accepted} readings · alerts opened ${opened} · resolved ${resolved}`);
}

console.log(`Sending readings to ${base} every ${interval} s. Press Ctrl+C to stop.`);
for (;;) {
  try { await step(); } catch (e) { console.log(`Could not send readings: ${e.message}`); }
  await new Promise((r) => setTimeout(r, interval * 1000));
}
