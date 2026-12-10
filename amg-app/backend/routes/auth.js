// backend/routes/auth.js
// Jobs: register, login, me, logout

import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { query } from '../lib/db.js';
import { authRequired, signToken } from '../lib/auth.js';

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

function setAuthCookie(res, token) {
  res.cookie('token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'none',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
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
      return res.status(400).json({ success: false, message: 'Enter your full name.' });
    }
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
    }
    if (!isValidPhone(cleanPhone)) {
      return res.status(400).json({ success: false, message: 'Enter a valid Ghana phone number (e.g. 0551234567).' });
    }
    if (!password || String(password).length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
    }

    // One generic message - don't tell attacker if email OR phone exists
    const existing = await query(
      `SELECT id FROM users WHERE LOWER(email) = $1 OR phone = $2 LIMIT 1`,
      [cleanEmail, cleanPhone]
    );
    if (existing.rows.length) {
      return res.status(400).json({
        success: false,
        message: 'An account with these details already exists. Try logging in.',
      });
    }

    const hashed = await bcrypt.hash(String(password), 12);
    const id = crypto.randomUUID();
    const amgId = 'AMG' + String(Date.now()).slice(-6) + Math.floor(100 + Math.random() * 900);

    const result = await query(
      `INSERT INTO users (id, full_name, email, phone, password, amg_id, balance, total_deposits, total_spent, role)
       VALUES ($1, $2, $3, $4, $5, $6, 0, 0, 0, 'user')
       RETURNING id, full_name, email, phone, amg_id, balance, total_deposits, total_spent, role, blocked, agent_tier`,
      [id, name, cleanEmail, cleanPhone, hashed, amgId]
    );

    const user = result.rows[0];
    const token = signToken(user);
    setAuthCookie(res, token);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      token,
      user: publicUser(user),
    });
  } catch (error) {
    console.error('Register error:', error);
    // Unique violation race - two registers at same time
    if (error.code === '23505') {
      return res.status(400).json({
        success: false,
        message: 'An account with these details already exists. Try logging in.',
      });
    }
    return res.status(500).json({ success: false, message: 'Registration failed. Please try again.' });
  }
});

// --------------------------------------------------
// LOGIN
// --------------------------------------------------
router.post('/login', async (req, res) => {
  try {
    const { email, phone, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPhone = phone ? normalizePhone(phone) : '';

    if ((!cleanEmail && !cleanPhone) || !password) {
      return res.status(400).json({ success: false, message: 'Enter your email/phone and password.' });
    }

    const result = await query(
      `SELECT id, full_name, email, phone, password, amg_id, balance, total_deposits, total_spent, role, blocked, agent_tier
       FROM users WHERE LOWER(email) = $1 OR phone = $2 LIMIT 1`,
      [cleanEmail || '__none__', cleanPhone || '__none__']
    );

    if (!result.rows.length) {
      // Same message as wrong password - don't reveal user exists
      return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });
    }

    const user = result.rows[0];

    if (user.blocked) {
      return res.status(403).json({ success: false, message: 'This account has been blocked. Contact support.' });
    }

    const match = await bcrypt.compare(String(password), user.password);
    if (!match) {
      return res.status(401).json({ success: false, message: 'Invalid email/phone or password.' });
    }

    const token = signToken(user);
    setAuthCookie(res, token);

    return res.json({
      success: true,
      message: 'Login successful.',
      token,
      user: publicUser(user),
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ success: false, message: 'Login failed. Please try again.' });
  }
});

// --------------------------------------------------
// ME - current user
// --------------------------------------------------
router.get('/me', authRequired, async (req, res) => {
  // req.user already comes from DB in authRequired - no extra query needed
  return res.json({ success: true, user: publicUser(req.user) });
});

// --------------------------------------------------
// LOGOUT
// --------------------------------------------------
router.post('/logout', (req, res) => {
  res.clearCookie('token', { path: '/' });
  return res.json({ success: true, message: 'Logged out.' });
});

export default router;
