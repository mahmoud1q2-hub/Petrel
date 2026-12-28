// Creates the smart_cmms database and all 40 tables from schema.sql.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const dir = path.dirname(fileURLToPath(import.meta.url));
const sql = fs.readFileSync(path.join(dir, 'schema.sql'), 'utf8');

const host = process.env.DB_HOST || 'localhost';
// MySQL 8 defaults to caching_sha2_password, which needs the server's public key on non-TLS connections.
// That is safe on this same machine (loopback), so it is only allowed for local hosts.
const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host);

const conn = await mysql.createConnection({
  host,
  allowPublicKeyRetrieval: isLocal,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  multipleStatements: true, // the schema file is one script that includes a trigger
});
try {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'smart_cmms' AND table_type = 'BASE TABLE'`
  );
  const existing = rows[0].n;
  if (existing >= 40) {
    console.log('Database smart_cmms already exists with all its tables. Nothing to create.');
  } else if (existing > 0) {
    console.error(
      `Database smart_cmms has only ${existing} of 40 tables (an earlier run stopped halfway).\n` +
      'Delete it in MySQL with:  DROP DATABASE smart_cmms;  then run this again.'
    );
    process.exitCode = 1;
  } else {
    await conn.query(sql);
    console.log('Database smart_cmms is ready.');
  }
} finally {
  await conn.end();
}
