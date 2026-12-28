import 'dotenv/config';
import mysql from 'mysql2/promise';

const host = process.env.DB_HOST || 'localhost';
// Needed for MySQL 8 caching_sha2_password without TLS. Only allowed for this machine (loopback).
const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host);

export const pool = mysql.createPool({
  host,
  allowPublicKeyRetrieval: isLocal,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'smart_cmms',
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  dateStrings: true, // keep DATE/DATETIME as plain strings (no timezone shifts)
  decimalNumbers: true,
});

export const query = async (sql, params = []) => {
  const [rows] = await pool.query(sql, params);
  return rows;
};
