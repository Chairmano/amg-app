// backend/lib/auth.js
// ONLY job: JWT signing / verifying + auth middleware

import jwt from 'jsonwebtoken';
import { query } from './db.js';

const IS_PROD = process.env.NODE_ENV === 'production';

// NEVER use a fallback secret in production.
// If you forget JWT_SECRET on Render, server must fail, not sign with "dev-secret"
if (IS_PROD && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set in production');
}

const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
const JWT_EXPIRES = process.env.JWT_EXPIRES || '7d';

export function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role || 'user',
    },
    JWT_SECRET,
    {
      expiresIn: JWT_EXPIRES,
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

function getTokenFromRequest(req) {
  // 1. Authorization header - best
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  // 2. HttpOnly cookie - for browser
  if (req.cookies?.token) return req.cookies.token;

  // NO query param ?token= - leaks in logs
  return null;
}

// Main guard - use on all protected routes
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
    } catch (e) {
      return res.status(401).json({
        success: false,
        message: 'Session expired. Please log in again.',
      });
    }

    // Always re-check user in DB - blocked / demoted users lose access instantly
    const result = await query(
      `SELECT id, email, full_name, role, blocked, balance
       FROM users WHERE id = $1 LIMIT 1`,
      [decoded.id]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        success: false,
        message: 'Account not found. Please log in again.',
      });
    }

    const user = result.rows[0];

    if (user.blocked) {
      return res.status(403).json({
        success: false,
        message: 'This account has been blocked. Contact support.',
      });
    }

    // Use DB role, NOT token role - so demotion works immediately
    req.user = {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role || 'user',
      balance: Number(user.balance || 0),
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

// Admin only - must be AFTER authRequired
export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Admin access required.',
    });
  }
  return next();
}

// Any of these roles - e.g. requireRole('admin', 'agent')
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

// Keep for old imports
export function requireNotBlocked(req, res, next) {
  if (req.user?.blocked) {
    return res.status(403).json({
      success: false,
      message: 'This account has been blocked.',
    });
  }
  return next();
}