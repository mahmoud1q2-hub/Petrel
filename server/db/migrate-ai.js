// Adds the AI integration to an existing database: asset.ai_equipment_type and the ai_inference table.
// Safe to run more than once.
import 'dotenv/config';
import { pool } from '../src/db.js';

const conn = await pool.getConnection();
const q = async (sql, params = []) => (await conn.query(sql, params))[0];
const db = process.env.DB_NAME || 'smart_cmms';

try {
  const has = await q(
    'SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?',
    [db, 'asset', 'ai_equipment_type']);
  if (!has.length) {
    await q(`ALTER TABLE asset ADD COLUMN ai_equipment_type ENUM('engine','pump','compressor') NULL AFTER serial_number`);
    console.log('asset: ai_equipment_type added.');
  }
  await q(`CREATE TABLE IF NOT EXISTS ai_inference (
    inference_id   BIGINT AUTO_INCREMENT PRIMARY KEY,
    asset_id       INT NOT NULL,
    model_id       INT NOT NULL,
    equipment_type ENUM('engine','pump','compressor') NOT NULL,
    source         ENUM('manual','sensors','scan') NOT NULL,
    observed_at    DATETIME NULL,
    received_at    DATETIME NOT NULL,
    model_version  CHAR(64) NOT NULL,
    input_json     JSON NOT NULL,
    output_json    JSON NOT NULL,
    risk_id        INT NULL,
    requested_by   INT NULL,
    INDEX idx_inference_asset (asset_id, received_at),
    FOREIGN KEY (asset_id)     REFERENCES asset(asset_id) ON DELETE CASCADE,
    FOREIGN KEY (model_id)     REFERENCES ai_model(model_id),
    FOREIGN KEY (risk_id)      REFERENCES risk_score(risk_id) ON DELETE SET NULL,
    FOREIGN KEY (requested_by) REFERENCES app_user(user_id) ON DELETE SET NULL
  ) ENGINE=InnoDB`);
  console.log('AI tables are ready.');
} catch (e) {
  console.error('AI migration failed:', e.sqlMessage || e.message);
  process.exitCode = 1;
} finally {
  conn.release();
  await pool.end();
}
