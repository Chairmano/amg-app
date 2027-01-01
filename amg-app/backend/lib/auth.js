
// backend/lib/auth.js
// Jobs: password hashing, password verification, JWT signing and auth middleware

import crypto from 'crypto';
import { promisify } from 'util';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from './db.js';

const scrypt = promisify(crypto.scrypt);

const IS_PROD = process.env.NODE_ENV === 'production';

if (IS_PROD && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set in production');
}

const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
const JWT_EXPIRES = process.env.JWT_EXPIRES || '7d';

// --------------------------------------------------
// PASSWORD HASHING
// New accounts use bcrypt.
// Old scrypt accounts remain supported.
// --------------------------------------------------

export async function hashPassword(password) {
  return bcrypt.hash(String(password), 12);
}

export function isLegacyScryptHash(stored) {
  if (typeof stored !== 'string') return false;

  const parts = stored.split(':');

  return (
    parts.length === 2 &&
    /^[a-f0-9]{32}$/i.test(parts[0]) &&
    /^[a-f0-9]{128}$/i.test(parts[1])
  );
}

export async function checkPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;

  // New bcrypt passwords
  if (/^\$2[aby]\$/.test(stored)) {
    try {
      return await bcrypt.compare(String(password), stored);
    } catch {
      return false;
    }
  }

  // Original AMG APP scrypt passwords
  if (isLegacyScryptHash(stored)) {
    try {
      const [salt, savedHash] = stored.split(':');

      const savedBuffer = Buffer.from(savedHash, 'hex');

      const testBuffer = await scrypt(
        String(password),
        salt,
        64
      );

      return (
        savedBuffer.length === testBuffer.length &&
        crypto.timingSafeEqual(savedBuffer, testBuffer)
      );
    } catch {
      return false;
    }
  }

  return false;
}

// --------------------------------------------------
// JWT
// --------------------------------------------------

export function signToken(user, options = {}) {
  const rememberMe = options.rememberMe === true;
  const expiresIn = rememberMe ? '30d' : '7d';
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role || 'user',
      rememberMe,
    },
    JWT_SECRET,
    {
      expiresIn,
      issuer: 'amg-app',
      audience: 'amg-users',
    }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET, {
    issuer: 'amg-app',
    audience: 'amg-users',
  });
}

// --------------------------------------------------
// TOKEN EXTRACTION
// --------------------------------------------------

function getTokenFromRequest(req) {
  const authHeader = req.headers.authorization || '';

  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  if (req.cookies?.token) {
    return req.cookies.token;
  }

  return null;
}

// --------------------------------------------------
// AUTHENTICATION MIDDLEWARE
// --------------------------------------------------

export async function authRequired(req, res, next) {
  try {
    const token = getTokenFromRequest(req);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Please log in to continue.',
      });
    }

    let decoded;

    try {
      decoded = verifyToken(token);
    } catch {
      return res.status(401).json({
        success: false,
        message: 'Session expired. Please log in again.',
      });
    }

    const result = await query(
      `SELECT
         id, email, full_name, phone, amg_id, role, blocked,
         balance, total_deposits, total_spent, agent_tier
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [decoded.id]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        success: false,
        message: 'Account not found. Please log in again.',
      });
    }

    const user = result.rows[0];
    req.auth = decoded;

    if (user.blocked) {
      return res.status(403).json({
        success: false,
        message: 'This account has been blocked. Contact support.',
      });
    }

    req.user = {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      phone: user.phone || '',
      amg_id: user.amg_id || '',
      role: user.role || 'user',
      balance: Number(user.balance || 0),
      total_deposits: Number(user.total_deposits || 0),
      total_spent: Number(user.total_spent || 0),
      agent_tier: user.agent_tier || 'bronze',
      blocked: user.blocked,
    };

    return next();
  } catch (error) {
    console.error('Auth error:', error);

    return res.status(500).json({
      success: false,
      message: 'Authentication failed.',
    });
  }
}

// --------------------------------------------------
// ROLE PROTECTION
// --------------------------------------------------

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Admin access required.',
    });
  }

  return next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission for this action.',
      });
    }

    return next();
  };
}

export function requireNotBlocked(req, res, next) {
  if (req.user?.blocked) {
    return res.status(403).json({
      success: false,
      message: 'This account has been blocked.',
    });
  }

  return next();
}
