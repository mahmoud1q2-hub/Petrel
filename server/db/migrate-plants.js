// Adds multi-factory support to an existing database. Safe to run more than once.
// Creates the plant table, adds plant_id to app_user / asset / spare_part, and puts all
// existing data into one default plant ("North Plant"). Back up the database first.
import 'dotenv/config';
import { pool } from '../src/db.js';

const conn = await pool.getConnection();
const q = async (sql, params = []) => (await conn.query(sql, params))[0];
const db = process.env.DB_NAME || 'smart_cmms';
const hasColumn = async (table, col) =>
  (await q('SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?', [db, table, col])).length > 0;

try {
  await q(`CREATE TABLE IF NOT EXISTS plant (
    plant_id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL UNIQUE,
    code VARCHAR(30) NOT NULL UNIQUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);

  let [plant] = await q('SELECT plant_id FROM plant ORDER BY plant_id LIMIT 1');
  if (!plant) {
    const r = await q(`INSERT INTO plant (name, code) VALUES ('North Plant', 'NORTH')`);
    plant = { plant_id: r.insertId };
    console.log('Created the default plant "North Plant".');
  }
  const pid = plant.plant_id;

  // app_user: nullable (NULL = platform administrator)
  if (!(await hasColumn('app_user', 'plant_id'))) {
    await q('ALTER TABLE app_user ADD COLUMN plant_id INT NULL AFTER role_id');
    await q('ALTER TABLE app_user ADD CONSTRAINT fk_user_plant FOREIGN KEY (plant_id) REFERENCES plant(plant_id)');
    await q('UPDATE app_user SET plant_id = ?', [pid]);
    console.log('app_user: plant_id added.');
  }
  // asset and spare_part: required
  for (const [table, idx] of [['asset', 'idx_asset_plant'], ['spare_part', 'idx_part_plant']]) {
    if (await hasColumn(table, 'plant_id')) continue;
    await q(`ALTER TABLE ${table} ADD COLUMN plant_id INT NULL`);
    await q(`UPDATE ${table} SET plant_id = ?`, [pid]);
    await q(`ALTER TABLE ${table} MODIFY plant_id INT NOT NULL, ADD INDEX ${idx} (plant_id),
             ADD CONSTRAINT fk_${table}_plant FOREIGN KEY (plant_id) REFERENCES plant(plant_id)`);
    console.log(`${table}: plant_id added.`);
  }
  console.log('Plants are ready.');
} catch (e) {
  console.error('Migration failed:', e.sqlMessage || e.message);
  process.exitCode = 1;
} finally {
  conn.release();
  await pool.end();
}
