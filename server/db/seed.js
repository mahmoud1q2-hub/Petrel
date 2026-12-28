// Adds demo data that matches the Petrel design. Safe to run once on an empty database.
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const conn = await pool.getConnection();
const q = async (sql, params = []) => (await conn.query(sql, params))[0];
const days = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

try {
  const [{ c }] = await q('SELECT COUNT(*) AS c FROM app_user');
  if (c > 0) { console.log('The database already has users. Seed skipped.'); process.exit(0); }
  await conn.beginTransaction();

  let [plant] = await q('SELECT plant_id FROM plant ORDER BY plant_id LIMIT 1');
  if (!plant) plant = { plant_id: (await q(`INSERT INTO plant (name, code) VALUES ('North Plant', 'NORTH')`)).insertId };
  const plantId = plant.plant_id;

  for (const [name, d] of [['admin', 'Full access'], ['manager', 'Manager workspace'], ['technician', 'Technician workspace']]) {
    await q('INSERT INTO role (name, description) VALUES (?,?)', [name, d]);
  }
  const roleId = async (n) => (await q('SELECT role_id FROM role WHERE name = ?', [n]))[0].role_id;
  const user = async (role, full, username, email, pw) =>
    (await q('INSERT INTO app_user (role_id, plant_id, full_name, username, password_hash, email) VALUES (?,?,?,?,?,?)',
      [await roleId(role), plantId, full, username, await bcrypt.hash(pw, 10), email])).insertId;

  const manager = await user('manager', 'Maya Hassan', 'manager', 'manager@petrel.local', 'Manager@123');
  const sam = await user('technician', 'Sam Karim', 'sam', 'sam@petrel.local', 'Tech@123');
  const lena = await user('technician', 'Lena Farouk', 'lena', 'lena@petrel.local', 'Tech@123');
  await q('INSERT INTO technician (user_id, specialization, availability_status) VALUES (?,?,?),(?,?,?)',
    [sam, 'Rotating equipment', 'busy', lena, 'Electrical', 'available']);

  for (const [n, s] of [['Electric motors', 'vibration,temperature'], ['Centrifugal pumps', 'pressure,vibration'],
    ['Compressors', 'pressure,temperature'], ['Conveyors', 'current,speed']]) {
    await q('INSERT INTO asset_family (family_name, typical_sensors, model_type) VALUES (?,?,?)', [n, s, 'failure_prediction']);
  }
  const fam = async (n) => (await q('SELECT family_id FROM asset_family WHERE family_name = ?', [n]))[0].family_id;

  const assets = [
    ['Motor A-024', 'Motor', 'Electric motors', 'QR-A024', 'operational', 'North Plant / Line 2', 12450, 78],
    ['Motor A-017', 'Motor', 'Electric motors', 'QR-A017', 'operational', 'North Plant / Line 1', 9800, 91],
    ['Pump P-012', 'Pump', 'Centrifugal pumps', 'QR-P012', 'under_maintenance', 'North Plant / Utilities', 20310, 84],
    ['Compressor C-008', 'Compressor', 'Compressors', 'QR-C008', 'operational', 'North Plant / Air house', 15200, 88],
    ['Conveyor C-003', 'Conveyor', 'Conveyors', 'QR-C003', 'operational', 'North Plant / Packing', 7300, 95],
  ];
  const ids = {};
  for (const [name, cat, f, qr, st, loc, hrs, health] of assets) {
    const r = await q(
      `INSERT INTO asset (plant_id, name, category, family_id, qr_code, status, install_date, location, operational_hours, registered_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`, [plantId, name, cat, await fam(f), qr, st, '2022-03-15', loc, hrs, manager]);
    ids[name] = r.insertId;
    await q(`INSERT INTO asset_health (asset_id, health_score, status, source) VALUES (?,?,?, 'ai_model')`,
      [r.insertId, health, health >= 85 ? 'good' : health >= 60 ? 'warning' : 'critical']);
  }

  const wos = [
    ['Inspect drive-end bearing', 'Motor A-024', 'high', 'open', 0, sam],
    ['Replace inlet filter', 'Pump P-012', 'medium', 'assigned', 0, sam],
    ['Quarterly vibration analysis', 'Compressor C-008', 'medium', 'in_progress', 1, lena],
    ['Lubrication service', 'Conveyor C-003', 'low', 'assigned', 2, sam],
    ['Inspect coupling alignment', 'Motor A-017', 'medium', 'assigned', 3, sam],
  ];
  for (const [title, asset, pr, st, due, tech] of wos) {
    const issue = await q('INSERT INTO maintenance_issue (asset_id, reported_by, description, severity) VALUES (?,?,?,?)',
      [ids[asset], manager, title, pr]);
    const wo = await q(
      `INSERT INTO work_order (asset_id, maintenance_issue_id, title, priority, status, due_date, created_by)
       VALUES (?,?,?,?,?,?,?)`, [ids[asset], issue.insertId, title, pr, st, days(due), manager]);
    await q('INSERT INTO work_order_assignment (work_order_id, technician_id, assigned_by, status) VALUES (?,?,?,?)',
      [wo.insertId, tech, manager, 'accepted']);
  }

  // AI: one model, a prediction + risk score + recommendation for the motor
  const model = (await q(
    `INSERT INTO ai_model (model_name, model_type, algorithm, version, accuracy, status)
     VALUES ('Bearing failure predictor','failure_prediction','Gradient boosting','1.0',0.9100,'active')`)).insertId;
  const fp = (await q(
    `INSERT INTO failure_prediction (asset_id, model_id, failure_probability, warning_level, predicted_failure_date, predicted_condition)
     VALUES (?,?,?,?,?,?)`, [ids['Motor A-024'], model, 0.7400, 'high', days(21), 'Bearing wear'])).insertId;
  const rs = (await q(`INSERT INTO risk_score (asset_id, failure_prediction_id, model_id, score, severity) VALUES (?,?,?,?,?)`,
    [ids['Motor A-024'], fp, model, 72, 'high'])).insertId;
  await q(`INSERT INTO maintenance_recommendation (risk_id, recommended_action, priority) VALUES (?,?,?)`,
    [rs, 'Inspect the drive-end bearing and check lubrication within two weeks.', 'high']);
  for (const [a, p, w] of [['Pump P-012', 0.31, 'medium'], ['Compressor C-008', 0.18, 'low']]) {
    await q(`INSERT INTO failure_prediction (asset_id, model_id, failure_probability, warning_level, predicted_condition)
             VALUES (?,?,?,?, 'Normal')`, [ids[a], model, p, w]);
  }

  await conn.commit();
  console.log('Demo data added.\n  manager / Manager@123\n  sam / Tech@123');
} catch (e) {
  await conn.rollback();
  console.error('Seed failed:', e.message);
  process.exitCode = 1;
} finally {
  conn.release();
  await pool.end();
}
