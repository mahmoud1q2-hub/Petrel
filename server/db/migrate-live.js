// Adds live monitoring to an existing database: the ingest_key table and ai_inference.latest_reading_id.
// Safe to run more than once.
import 'dotenv/config';
import { pool } from '../src/db.js';

const conn = await pool.getConnection();
const q = async (sql, params = []) => (await conn.query(sql, params))[0];
const db = process.env.DB_NAME || 'smart_cmms';

try {
  await q(`CREATE TABLE IF NOT EXISTS ingest_key (
    key_id       INT AUTO_INCREMENT PRIMARY KEY,
    plant_id     INT NOT NULL,
    name         VARCHAR(100) NOT NULL,
    key_prefix   VARCHAR(16) NOT NULL,
    key_hash     CHAR(64) NOT NULL UNIQUE,
    active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_by   INT NULL,
    created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME NULL,
    FOREIGN KEY (plant_id)   REFERENCES plant(plant_id),
    FOREIGN KEY (created_by) REFERENCES app_user(user_id) ON DELETE SET NULL
  ) ENGINE=InnoDB`);

  const has = await q(
    'SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?',
    [db, 'ai_inference', 'latest_reading_id']);
  if (!has.length) {
    await q('ALTER TABLE ai_inference ADD COLUMN latest_reading_id BIGINT NULL AFTER requested_by');
    console.log('ai_inference: latest_reading_id added.');
  }
  console.log('Live monitoring tables are ready.');
} catch (e) {
  console.error('Live monitoring migration failed:', e.sqlMessage || e.message);
  process.exitCode = 1;
} finally {
  conn.release();
  await pool.end();
}
