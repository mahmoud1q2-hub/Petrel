// Creates an administrator, or promotes an existing user to administrator.
//   npm run create-admin -- <username> <password> "<Full name>" <email>   (new platform administrator: all plants)
//   npm run create-admin -- <username>                                    (promote an existing user, keeps their plant)
//   npm run create-admin -- <username> --platform                         (promote and give access to all plants)
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const args = process.argv.slice(2);
const platform = args.includes('--platform');
const [username, password, fullName, email] = args.filter((a) => !a.startsWith('--'));
if (!username) {
  console.log('Usage:\n  npm run create-admin -- <username> <password> "<Full name>" <email>\n  npm run create-admin -- <username>   (promote an existing user)');
  process.exit(1);
}

try {
  await pool.query(`INSERT IGNORE INTO role (name, description) VALUES ('admin', 'Full access')`);
  const [[role]] = await pool.query(`SELECT role_id FROM role WHERE name = 'admin'`);
  const [[existing]] = await pool.query('SELECT user_id FROM app_user WHERE username = ?', [username]);

  if (existing) {
    await pool.query('UPDATE app_user SET role_id = ?, status = ? WHERE user_id = ?', [role.role_id, 'active', existing.user_id]);
    if (platform) await pool.query('UPDATE app_user SET plant_id = NULL WHERE user_id = ?', [existing.user_id]);
    if (password) {
      if (password.length < 8) throw new Error('Password must be at least 8 characters.');
      await pool.query('UPDATE app_user SET password_hash = ? WHERE user_id = ?', [await bcrypt.hash(password, 10), existing.user_id]);
    }
    console.log(`"${username}" is now an administrator${platform ? ' for all plants' : ' of their plant'}.`);
  } else {
    if (!password || !fullName || !email) throw new Error('A new admin needs a password, full name and email.');
    if (password.length < 8) throw new Error('Password must be at least 8 characters.');
    await pool.query('INSERT INTO app_user (role_id, plant_id, full_name, username, password_hash, email) VALUES (?, NULL, ?,?,?,?)',
      [role.role_id, fullName, username, await bcrypt.hash(password, 10), email]);
    console.log(`Platform administrator "${username}" created (can open every plant).`);
  }
} catch (e) {
  console.error('Failed:', e.sqlMessage || e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
