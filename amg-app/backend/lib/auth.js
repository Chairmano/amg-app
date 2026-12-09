// backend/lib/auth.js
// ONLY job: hash password, check password, make token, check token
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'amg-secret-change-me';
const JWT_EXPIRES = '7d';

// ---- Password ----
// Uses scrypt - built into Node, no extra package needed

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function checkPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const testHash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return crypto.timingSafeEqual(
    Buffer.from(hash, 'hex'),
    Buffer.from(testHash, 'hex')
  );
}

// ---- Token ----

export function makeToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      fullName: user.fullName || user.full_name,
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES }
  );
}

// Never send password back to frontend
export function safeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    fullName: user.fullName || user.full_name,
    email: user.email,
    phone: user.phone,
    amgId: user.amgId || user.amg_id,
    balance: Number(user.balance || 0),
    totalDeposits: Number(user.totalDeposits ?? user.total_deposits ?? 0),
    totalSpent: Number(user.totalSpent ?? user.total_spent ?? 0),
    createdAt: user.createdAt || user.created_at,
  };
}

// ---- Middleware ----
// If token is missing or bad, stop here. No demo user, no fallback.

export function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.replace('Bearer ', '').trim();

  if (!token) {
    return res.status(401).json({ error: 'Not logged in. Please login.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Session expired. Please login again.' });
  }
}