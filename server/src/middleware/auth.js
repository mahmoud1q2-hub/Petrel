import jwt from 'jsonwebtoken';
import { query } from '../db.js';

const secret = () => process.env.JWT_SECRET || 'dev-secret';
const TOKEN_VERSION = 2; // bumped when plants were added: older sessions must sign in again

export const signToken = (user) =>
  jwt.sign(
    { v: TOKEN_VERSION, id: user.user_id, role: user.role, name: user.full_name, plantId: user.plant_id ?? null },
    secret(),
    { expiresIn: '12h' }
  );

/**
 * Verifies the token and works out which plant this request is for (req.plantId).
 * - Everyone belongs to one plant and only ever sees that plant's data.
 * - A platform administrator (role admin, no plant) picks a plant with the X-Plant-Id header.
 */
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Sign in to continue.' });

  let payload;
  try {
    payload = jwt.verify(token, secret());
  } catch {
    return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
  }
  if (payload.v !== TOKEN_VERSION) return res.status(401).json({ error: 'Your session has expired. Sign in again.' });

  req.user = payload;
  req.superAdmin = payload.role === 'admin' && !payload.plantId;

  if (payload.plantId) {
    req.plantId = payload.plantId;
  } else if (req.superAdmin) {
    const wanted = Number(req.headers['x-plant-id']);
    const [row] = wanted ? await query('SELECT plant_id FROM plant WHERE plant_id = ?', [wanted]) : [];
    const [first] = row ? [] : await query('SELECT plant_id FROM plant ORDER BY plant_id LIMIT 1');
    req.plantId = (row || first)?.plant_id ?? null;
  } else {
    return res.status(401).json({ error: 'Your account is not assigned to a plant. Ask an administrator.' });
  }
  if (!req.plantId) return res.status(409).json({ error: 'No plant exists yet. Create one first.' });
  next();
}

// Managers and admins share the manager workspace.
export const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'You do not have access to this action.' });
  }
  next();
};

export const requireSuperAdmin = (req, res, next) => {
  if (!req.superAdmin) return res.status(403).json({ error: 'Only a platform administrator can do this.' });
  next();
};

export const MANAGER_ROLES = ['manager', 'admin'];
