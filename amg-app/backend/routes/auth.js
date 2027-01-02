
// backend/routes/auth.js
// Jobs: register, login, me, logout

import express from 'express';
import crypto from 'crypto';
import { query } from '../lib/db.js';
import {
  authRequired,
  signToken,
  hashPassword,
  checkPassword,
  isLegacyScryptHash,
} from '../lib/auth.js';

const router = express.Router();

function normalizePhone(raw) {
  if (!raw) return '';

  let p = String(raw).trim().replace(/[\s-]/g, '');

  if (p.startsWith('+233')) return p;
  if (p.startsWith('233')) return '+' + p;
  if (p.startsWith('0')) return '+233' + p.slice(1);

  return p;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidPhone(phone) {
  return /^\+233\d{9}$/.test(phone);
}

function publicUser(user) {
  return {
    id: user.id,
    fullName: user.full_name,
    full_name: user.full_name,
    email: user.email,
    phone: user.phone,
    amgId: user.amg_id,
    amg_id: user.amg_id,
    balance: Number(user.balance || 0),
    totalDeposits: Number(user.total_deposits || 0),
    totalSpent: Number(user.total_spent || 0),
    role: user.role || 'user',
    blocked: !!user.blocked,
    agentTier: user.agent_tier || 'bronze',
  };
}

function setAuthCookie(res, token, rememberMe = false) {
  res.cookie('token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'none',
    maxAge: (rememberMe ? 30 : 7) * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

// --------------------------------------------------
// REGISTER
// --------------------------------------------------

router.post('/register', async (req, res) => {
  try {
    const { fullName, full_name, email, phone, password } = req.body || {};

    const name = String(fullName || full_name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPhone = normalizePhone(phone);

    if (name.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Enter your full name.',
      });
    }

    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid email address.',
      });
    }

    if (!isValidPhone(cleanPhone)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid Ghana phone number.',
      });
    }

    if (!password || String(password).length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters.',
      });
    }

    const existing = await query(
      `SELECT id FROM users
       WHERE LOWER(email) = $1 OR phone = $2
       LIMIT 1`,
      [cleanEmail, cleanPhone]
    );

    if (existing.rows.length) {
      return res.status(400).json({
        success: false,
        message: 'An account with these details already exists. Try logging in.',
      });
    }

    const hashed = await hashPassword(password);

    const id = crypto.randomUUID();

    const amgId =
      'AMG' +
      String(Date.now()).slice(-6) +
      Math.floor(100 + Math.random() * 900);

    const result = await query(
      `INSERT INTO users
       (id, full_name, email, phone, password, amg_id,
        balance, total_deposits, total_spent, role)
       VALUES ($1, $2, $3, $4, $5, $6, 0, 0, 0, 'user')
       RETURNING id, full_name, email, phone, amg_id,
       balance, total_deposits, total_spent, role, blocked, agent_tier`,
      [id, name, cleanEmail, cleanPhone, hashed, amgId]
    );

    const user = result.rows[0];
    const token = signToken(user, { rememberMe: true });

    setAuthCookie(res, token, true);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      token,
      user: publicUser(user),
    });
  } catch (error) {
    console.error('Register error:', error);

    if (error.code === '23505') {
      return res.status(400).json({
        success: false,
        message: 'An account with these details already exists. Try logging in.',
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Registration failed. Please try again.',
    });
  }
});

// --------------------------------------------------
// LOGIN
// --------------------------------------------------

router.post('/login', async (req, res) => {
  try {
    const { email, phone, password, rememberMe = false } = req.body || {};

    const suppliedEmail = String(email || '').trim().toLowerCase();
    const suppliedPhone = String(phone || '').trim();

    if (!password || (!suppliedEmail && !suppliedPhone)) {
      return res.status(400).json({
        success: false,
        message: 'Enter your email/phone and password.',
      });
    }

    // If the email field contains an email, search ONLY by email.
    // If it contains a phone number, normalize and search by phone.
    // This prevents a shared phone number selecting the wrong account.
    let result;

    if (suppliedEmail.includes('@')) {
      result = await query(
        `SELECT id, full_name, email, phone, password, amg_id,
         balance, total_deposits, total_spent, role, blocked, agent_tier, email_verified
         FROM users
         WHERE LOWER(email) = $1
         LIMIT 1`,
        [suppliedEmail]
      );
    } else {
      const loginPhone = normalizePhone(suppliedEmail || suppliedPhone);

      if (!isValidPhone(loginPhone)) {
        return res.status(401).json({
          success: false,
          message: 'Invalid email/phone or password.',
        });
      }

      result = await query(
        `SELECT id, full_name, email, phone, password, amg_id,
         balance, total_deposits, total_spent, role, blocked, agent_tier, email_verified
         FROM users
         WHERE phone = $1
         LIMIT 1`,
        [loginPhone]
      );
    }

    if (!result.rows.length) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email/phone or password.',
      });
    }

    const user = result.rows[0];

    if (user.blocked) {
      return res.status(403).json({
        success: false,
        message: 'This account has been blocked. Contact support.',
      });
    }

    const match = await checkPassword(password, user.password);

    if (!match) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email/phone or password.',
      });
    }

    if (user.email_verified === false) return res.status(403).json({success:false,code:'EMAIL_NOT_VERIFIED',message:'Please verify your email address before signing in. Check your inbox or request a new verification link.'});\n\n    // Upgrade old scrypt password to bcrypt after successful login.
    // Account ID, role, balance and other records remain unchanged.
    if (isLegacyScryptHash(user.password)) {
      const upgradedHash = await hashPassword(password);

      await query(
        `UPDATE users SET password = $1 WHERE id = $2`,
        [upgradedHash, user.id]
      );
    }

    const keepSignedIn = rememberMe === true;
    const token = signToken(user, { rememberMe: keepSignedIn });

    setAuthCookie(res, token, keepSignedIn);

    return res.json({
      success: true,
      message: 'Login successful.',
      token,
      user: publicUser(user),
    });
  } catch (error) {
    console.error('Login error:', error);

    return res.status(500).json({
      success: false,
      message: 'Login failed. Please try again.',
    });
  }
});

// --------------------------------------------------
// ME
// --------------------------------------------------

router.get('/me', authRequired, async (req, res) => {
  // Sliding renewal: extend a valid session when the customer returns to AMG.
  // The original Remember me choice is carried in the signed JWT.
  const rememberMe = req.auth?.rememberMe === true;
  const token = signToken(req.user, { rememberMe });
  setAuthCookie(res, token, rememberMe);

  return res.json({
    success: true,
    token,
    user: publicUser(req.user),
  });
});

// --------------------------------------------------
// LOGOUT
// --------------------------------------------------

router.post('/logout', (req, res) => {
  res.clearCookie('token', { path: '/' });

  return res.json({
    success: true,
    message: 'Logged out.',
  });
});

export default router;
