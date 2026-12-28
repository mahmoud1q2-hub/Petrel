// Adds realistic plant activity on top of the basic demo data (run after db:seed):
// 14 assets with 14 days of health history, sensors and live alerts, AI risk scores,
// spare parts, preventive schedules, more technicians and work orders.
// Safe to run once. It stops if sensors already exist.
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const conn = await pool.getConnection();
const q = async (sql, params = []) => (await conn.query(sql, params))[0];

// --- time helpers: use the database clock so dates line up with CURDATE()/NOW() in queries ---
const [{ n: dbNow }] = await q('SELECT NOW() AS n');
const base = new Date(dbNow.replace(' ', 'T'));
const p2 = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
const minsAgo = (m) => stamp(new Date(base.getTime() - m * 60000));
const dayOffset = (d) => stamp(new Date(base.getTime() + d * 86400000)).slice(0, 10);

let seed = 7; // deterministic noise so every run looks the same
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const noise = (amp) => (rnd() * 2 - 1) * amp;
const healthStatus = (v) => (v >= 80 ? 'good' : v >= 60 ? 'warning' : 'critical');

try {
  const [{ c: users }] = await q('SELECT COUNT(*) AS c FROM app_user');
  if (!users) { console.log('Run "npm run db:seed" first.'); process.exit(1); }
  const [{ c: sensors }] = await q('SELECT COUNT(*) AS c FROM iot_sensor');
  if (sensors > 0) { console.log('Live demo data is already there. Skipped.'); process.exit(0); }

  await conn.beginTransaction();

  const plantId = (await q('SELECT plant_id FROM plant ORDER BY plant_id LIMIT 1'))[0]?.plant_id;
  if (!plantId) throw new Error('No plant found. Run the migration first (npm run db:migrate).');

  const idOf = async (sql, p) => (await q(sql, p))[0]?.id;
  const manager = await idOf(`SELECT u.user_id AS id FROM app_user u JOIN role r ON r.role_id = u.role_id
                               WHERE r.name IN ('manager','admin') ORDER BY u.user_id LIMIT 1`);
  const techRole = await idOf(`SELECT role_id AS id FROM role WHERE name = 'technician'`);

  // ---------- technicians ----------
  const hash = await bcrypt.hash('Tech@123', 10);
  const newTechs = [
    ['Omar Khalil', 'omar', 'Mechanical', 'busy'],
    ['Yara Mansour', 'yara', 'Instrumentation', 'busy'],
    ['Rami Saleh', 'rami', 'Hydraulics', 'available'],
  ];
  for (const [full, username, spec, avail] of newTechs) {
    if (await idOf('SELECT user_id AS id FROM app_user WHERE username = ?', [username])) continue;
    const r = await q('INSERT INTO app_user (role_id, plant_id, full_name, username, password_hash, email) VALUES (?,?,?,?,?,?)',
      [techRole, plantId, full, username, hash, `${username}@petrel.local`]);
    await q('INSERT INTO technician (user_id, specialization, availability_status) VALUES (?,?,?)', [r.insertId, spec, avail]);
  }
  const tech = {};
  for (const u of ['sam', 'lena', 'omar', 'yara', 'rami']) {
    tech[u] = await idOf('SELECT user_id AS id FROM app_user WHERE username = ?', [u]);
  }

  // ---------- families ----------
  for (const [name, sensorsList] of [['Chillers', 'temperature,flow'], ['Hydraulic presses', 'pressure'],
    ['Gearboxes', 'vibration,temperature'], ['Boilers', 'temperature,pressure']]) {
    await q(`INSERT IGNORE INTO asset_family (family_name, typical_sensors, model_type) VALUES (?,?, 'failure_prediction')`, [name, sensorsList]);
  }
  const fam = (name) => idOf('SELECT family_id AS id FROM asset_family WHERE family_name = ?', [name]);

  // ---------- assets (name, category, family, qr, status, location, hours, target health, health slope/day, sensors) ----------
  // sensors: [type, unit, normal level, warning limit, critical limit]
  const T = ['temperature', '°C'], V = ['vibration', 'mm/s'], P = ['pressure', 'bar'], C = ['current', 'A'];
  const plan = [
    ['Motor A-024', null, null, null, null, null, null, 78, 1.1, [[...V, 4.2, 7.1, 11], [...T, 62, 85, 100]]],
    ['Motor A-017', null, null, null, null, null, null, 91, 0.1, [[...V, 2.4, 7.1, 11]]],
    ['Pump P-012', null, null, null, null, null, null, 84, -0.2, [[...P, 5.8, 8.5, 10], [...V, 2.8, 7.1, 11]]],
    ['Compressor C-008', null, null, null, null, null, null, 88, 0.2, [[...P, 7.4, 9.2, 10.5], [...T, 74, 95, 110]]],
    ['Conveyor C-003', null, null, null, null, null, null, 95, 0, [[...C, 14, 22, 28]]],
    ['Process Chiller CH-502', 'Chiller', 'Chillers', 'QR-CH502', 'under_maintenance', 'Plant B / Utilities', 18400, 54, 1.6, [[...T, 6.5, 9, 12]]],
    ['Extruder Main Motor M-302', 'Motor', 'Electric motors', 'QR-M302', 'out_of_service', 'Plant B / Extrusion', 15100, 47, 1.8, [[...V, 3.8, 7.1, 11], [...T, 64, 85, 100]]],
    ['Boiler Feed Pump P-102', 'Pump', 'Centrifugal pumps', 'QR-P102', 'operational', 'Plant A / Boiler house', 22650, 71, 1.0, [[...T, 58, 80, 95]]],
    ['Cooling Water Pump P-101', 'Pump', 'Centrifugal pumps', 'QR-P101', 'operational', 'Plant A / Cooling', 11200, 86, -0.1, [[...P, 4.2, 6.5, 8]]],
    ['Conveyor Drive Motor M-301', 'Motor', 'Electric motors', 'QR-M301', 'operational', 'Plant A / Packaging', 8900, 77, 0.9, [[...V, 3.1, 7.1, 11]]],
    ['Air Compressor C-202', 'Compressor', 'Compressors', 'QR-C202', 'operational', 'Plant A / Air house', 13800, 90, 0.1, [[...V, 2.9, 7.1, 11], [...P, 7.2, 9.2, 10.5]]],
    ['Hydraulic Press H-110', 'Press', 'Hydraulic presses', 'QR-H110', 'operational', 'Plant B / Forming', 10400, 68, 1.2, [[...P, 180, 230, 260]]],
    ['Packaging Gearbox G-210', 'Gearbox', 'Gearboxes', 'QR-G210', 'operational', 'Plant A / Packaging', 7600, 82, 0.3, [[...T, 55, 80, 95]]],
    ['Steam Boiler B-401', 'Boiler', 'Boilers', 'QR-B401', 'operational', 'Plant A / Boiler house', 26100, 93, 0, [[...P, 9.5, 11.5, 13]]],
  ];

  const asset = {}; // name -> { id, sensors: [{id, type, unit, level, warn, crit}] }
  for (const [name, cat, family, qr, status, loc, hrs, target, slope, sens] of plan) {
    let id = await idOf('SELECT asset_id AS id FROM asset WHERE name = ? AND plant_id = ?', [name, plantId]);
    if (!id) {
      const r = await q(
        `INSERT INTO asset (plant_id, name, category, family_id, qr_code, status, install_date, location, operational_hours, registered_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [plantId, name, cat, family ? await fam(family) : null, qr, status || 'operational', dayOffset(-900 - Math.floor(rnd() * 900)), loc, hrs ?? 0, manager]);
      id = r.insertId;
    }
    asset[name] = { id, target, slope, sens, sensors: [] };
  }

  // ---------- 14 days of health history ----------
  const healthRows = [];
  for (const a of Object.values(asset)) {
    for (let d = 13; d >= 1; d--) {
      const v = Math.min(100, Math.max(5, a.target + a.slope * d + noise(1.2)));
      healthRows.push([a.id, v.toFixed(2), healthStatus(v), 'ai_model', `${dayOffset(-d)} 06:00:00`]);
    }
    healthRows.push([a.id, a.target.toFixed(2), healthStatus(a.target), 'ai_model', minsAgo(2)]);
  }
  await q('INSERT INTO asset_health (asset_id, health_score, status, source, recorded_at) VALUES ?', [healthRows]);

  // ---------- sensors, thresholds, recent readings ----------
  for (const [name, a] of Object.entries(asset)) {
    for (const [type, unit, level, warn, crit] of a.sens) {
      const code = `IOT-${a.id}-${type.slice(0, 4).toUpperCase()}`;
      const r = await q(`INSERT INTO iot_sensor (asset_id, device_code, sensor_type, unit, status, installed_at)
                         VALUES (?,?,?,?, 'active', ?)`, [a.id, code, type, unit, minsAgo(60 * 24 * 200)]);
      await q('INSERT INTO sensor_threshold (sensor_id, warning_high, critical_high, updated_by) VALUES (?,?,?,?)',
        [r.insertId, warn, crit, manager]);
      for (let k = 7; k >= 1; k--) {
        await q('INSERT INTO sensor_reading (sensor_id, `value`, recorded_at) VALUES (?,?,?)',
          [r.insertId, (level * (1 + noise(0.04))).toFixed(4), minsAgo(k * 30 + 5)]);
      }
      a.sensors.push({ id: r.insertId, type, unit, level, warn, crit });
    }
  }

  // ---------- live alerts (newest first on the dashboard) ----------
  const alertPlan = [
    ['Extruder Main Motor M-302', 'vibration', 'critical', 4],
    ['Process Chiller CH-502', 'temperature', 'critical', 12],
    ['Motor A-024', 'vibration', 'critical', 55],
    ['Boiler Feed Pump P-102', 'temperature', 'warning', 70],
    ['Conveyor Drive Motor M-301', 'vibration', 'warning', 180],
  ];
  const alertId = {};
  for (const [name, type, level, ago] of alertPlan) {
    const s = asset[name].sensors.find((x) => x.type === type);
    const limit = level === 'critical' ? s.crit : s.warn;
    const value = (limit * (level === 'critical' ? 1.08 : 1.05)).toFixed(4);
    const r = await q('INSERT INTO sensor_reading (sensor_id, `value`, recorded_at) VALUES (?,?,?)', [s.id, value, minsAgo(ago)]);
    const al = await q(
      `INSERT INTO sensor_alert (reading_id, alert_level, breach_direction, threshold_value, status, created_at)
       VALUES (?,?, 'above_high', ?, 'open', ?)`, [r.insertId, level, limit, minsAgo(ago)]);
    alertId[`${name}|${type}`] = al.insertId;
  }

  // ---------- AI: predictions, risk scores, recommendations ----------
  let modelId = await idOf('SELECT model_id AS id FROM ai_model ORDER BY model_id LIMIT 1');
  if (!modelId) {
    modelId = (await q(`INSERT INTO ai_model (model_name, model_type, algorithm, version, accuracy, status)
                        VALUES ('Bearing failure predictor','failure_prediction','Gradient boosting','1.0',0.9100,'active')`)).insertId;
  }
  // name, failure probability, risk score, severity, warning level, days to failure, condition
  const risk = [
    ['Extruder Main Motor M-302', 0.94, 91, 'critical', 'critical', 5, 'Bearing seizure'],
    ['Process Chiller CH-502', 0.81, 82, 'high', 'high', 13, 'Compressor overheating'],
    ['Motor A-024', 0.74, 74, 'high', 'high', 21, 'Bearing wear'],
    ['Boiler Feed Pump P-102', 0.55, 58, 'medium', 'medium', 34, 'Seal degradation'],
    ['Conveyor Drive Motor M-301', 0.46, 49, 'medium', 'medium', 41, 'Belt misalignment'],
    ['Hydraulic Press H-110', 0.41, 46, 'medium', 'medium', 52, 'Pressure drift'],
    ['Pump P-012', 0.2, 22, 'low', 'low', null, 'Normal'],
    ['Compressor C-008', 0.14, 17, 'low', 'low', null, 'Normal'],
    ['Packaging Gearbox G-210', 0.12, 15, 'low', 'low', null, 'Normal'],
    ['Cooling Water Pump P-101', 0.09, 12, 'low', 'low', null, 'Normal'],
    ['Air Compressor C-202', 0.08, 10, 'low', 'low', null, 'Normal'],
    ['Motor A-017', 0.06, 9, 'low', 'low', null, 'Normal'],
    ['Steam Boiler B-401', 0.05, 8, 'low', 'low', null, 'Normal'],
    ['Conveyor C-003', 0.04, 6, 'low', 'low', null, 'Normal'],
  ];
  const riskId = {};
  for (const [name, prob, score, sev, level, days, cond] of risk) {
    const fp = await q(
      `INSERT INTO failure_prediction (asset_id, model_id, failure_probability, warning_level, predicted_failure_date, predicted_condition)
       VALUES (?,?,?,?,?,?)`, [asset[name].id, modelId, prob, level, days ? dayOffset(days) : null, cond]);
    const rs = await q(
      `INSERT INTO risk_score (asset_id, failure_prediction_id, model_id, score, severity) VALUES (?,?,?,?,?)`,
      [asset[name].id, fp.insertId, modelId, score, sev]);
    riskId[name] = rs.insertId;
  }
  await q(`INSERT INTO maintenance_recommendation (risk_id, recommended_action, priority) VALUES (?,?,?),(?,?,?)`, [
    riskId['Extruder Main Motor M-302'], 'Stop the extruder at the next window and replace the main motor bearings.', 'critical',
    riskId['Process Chiller CH-502'], 'Clean the condenser coils and check refrigerant charge within two weeks.', 'high',
  ]);

  // ---------- spare parts and stock ----------
  const parts = [
    ['V-Belt SPB 2360', 'Belts', 21, 0, 4, 10, 'Warehouse A / Bin 4'],
    ['Bearing 6205-2RS', 'Bearings', 9.5, 24, 12, 30, 'Warehouse A / Rack 1'],
    ['Mechanical seal 45 mm', 'Seals', 148, 2, 2, 3, 'Warehouse A / Rack 3'],
    ['Motor winding set 15 kW', 'Motors', 1480, 1, 1, 2, 'Warehouse B / Rack 2'],
    ['Vibration probe', 'Sensors', 310, 1, 2, 3, 'Warehouse B / Rack 5'],
    ['Hydraulic hose 3/4 in', 'Hoses', 64, 14, 4, 6, 'Warehouse A / Rack 6'],
    ['Oil filter element', 'Filters', 27, 18, 5, 8, 'Warehouse A / Rack 2'],
    ['Coupling insert 90 mm', 'Couplings', 55, 9, 3, 5, 'Warehouse B / Rack 1'],
  ];
  for (const [i, [name, cat, price, stock, safety, reorder, loc]] of parts.entries()) {
    const sp = await q(
      `INSERT INTO spare_part (plant_id, name, category, barcode, unit_price, unit_of_measure, current_quantity, reorder_threshold, lead_time_days)
       VALUES (?,?,?,?,?, 'pcs', ?,?,?)`, [plantId, name, cat, `SP-${String(i + 1).padStart(4, '0')}`, price, stock, reorder, 7 + i]);
    await q('INSERT INTO inventory (part_id, location, current_stock, safety_stock, reorder_point) VALUES (?,?,?,?,?)',
      [sp.insertId, loc, stock, safety, reorder]);
  }

  // ---------- preventive schedules ----------
  const pmPlan = [
    ['Boiler Feed Pump P-102', 'Boiler feed pump 500 h service', 60, -2],
    ['Packaging Gearbox G-210', 'Gearbox oil change and inspection', 90, 1],
    ['Air Compressor C-202', 'Compressor filter replacement', 45, 3],
    ['Cooling Water Pump P-101', 'Pump seal and alignment check', 120, 5],
    ['Steam Boiler B-401', 'Boiler safety valve test', 180, 9],
  ];
  const pm = {};
  for (const [name, title, every, due] of pmPlan) {
    const r = await q(
      `INSERT INTO preventive_maintenance_schedule (asset_id, title, schedule_type, interval_days, start_date, next_due_date, created_by)
       VALUES (?,?, 'CALENDAR', ?,?,?,?)`, [asset[name].id, title, every, dayOffset(-300), dayOffset(due), manager]);
    pm[name] = r.insertId;
  }

  // ---------- work orders from different sources ----------
  const addOrder = async ({ asset: name, title, priority, status, due, source, by, hoursAgo }) => {
    const cols = { maintenance_issue_id: null, pm_schedule_id: null, sensor_alert_id: null };
    if (source.issue) {
      cols.maintenance_issue_id = (await q(
        'INSERT INTO maintenance_issue (asset_id, reported_by, description, severity) VALUES (?,?,?,?)',
        [asset[name].id, manager, title, priority])).insertId;
    }
    if (source.pm) cols.pm_schedule_id = pm[source.pm];
    if (source.alert) cols.sensor_alert_id = alertId[source.alert];
    const done = ['completed', 'closed'].includes(status);
    const wo = await q(
      `INSERT INTO work_order (asset_id, maintenance_issue_id, pm_schedule_id, sensor_alert_id, title, priority, status, due_date,
                               created_by, completed_at, closed_at, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [asset[name].id, cols.maintenance_issue_id, cols.pm_schedule_id, cols.sensor_alert_id, title, priority, status,
       due === null ? null : dayOffset(due), manager,
       done ? minsAgo(hoursAgo * 60) : null, status === 'closed' ? minsAgo(hoursAgo * 60) : null,
       minsAgo((done ? hoursAgo + 48 : 90) * 60)]);
    if (by) {
      await q(`INSERT INTO work_order_assignment (work_order_id, technician_id, assigned_by, status) VALUES (?,?,?, 'accepted')`,
        [wo.insertId, tech[by], manager]);
    }
  };

  await addOrder({ asset: 'Extruder Main Motor M-302', title: 'Check extruder main motor after vibration alarm', priority: 'critical', status: 'open', due: 0, source: { alert: 'Extruder Main Motor M-302|vibration' } });
  await addOrder({ asset: 'Process Chiller CH-502', title: 'Investigate chiller high temperature', priority: 'high', status: 'in_progress', due: 1, source: { alert: 'Process Chiller CH-502|temperature' }, by: 'yara' });
  await addOrder({ asset: 'Packaging Gearbox G-210', title: 'Gearbox oil change and inspection', priority: 'medium', status: 'in_progress', due: 1, source: { pm: 'Packaging Gearbox G-210' }, by: 'sam' });
  await addOrder({ asset: 'Boiler Feed Pump P-102', title: 'Boiler feed pump 500 h service', priority: 'high', status: 'assigned', due: -2, source: { pm: 'Boiler Feed Pump P-102' }, by: 'omar' });
  await addOrder({ asset: 'Air Compressor C-202', title: 'Compressor filter replacement', priority: 'low', status: 'assigned', due: 3, source: { pm: 'Air Compressor C-202' }, by: 'rami' });
  await addOrder({ asset: 'Motor A-017', title: 'Replace worn coupling insert', priority: 'medium', status: 'completed', due: -1, source: { issue: true }, by: 'sam', hoursAgo: 2 });
  await addOrder({ asset: 'Air Compressor C-202', title: 'Replace intake filter', priority: 'low', status: 'completed', due: -2, source: { issue: true }, by: 'lena', hoursAgo: 20 });
  await addOrder({ asset: 'Cooling Water Pump P-101', title: 'Grease pump bearings', priority: 'low', status: 'closed', due: -2, source: { issue: true }, by: 'sam', hoursAgo: 22 });
  await addOrder({ asset: 'Cooling Water Pump P-101', title: 'Inspect mechanical seal', priority: 'medium', status: 'completed', due: -3, source: { issue: true }, by: 'omar', hoursAgo: 30 });

  await conn.commit();
  console.log('Live demo data added: 14 assets, sensors, alerts, AI risk, spare parts, schedules, work orders.');
} catch (e) {
  await conn.rollback();
  console.error('Live demo seed failed:', e.message);
  process.exitCode = 1;
} finally {
  conn.release();
  await pool.end();
}
