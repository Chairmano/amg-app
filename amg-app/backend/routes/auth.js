import express from 'express';
import { hashPassword, checkPassword, makeToken, safeUser, authRequired } from '../lib/auth.js';
import { getPool, initDB } from '../lib/db.js';

const router = express.Router();

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    fullName: row.full_name,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone,
    amgId: row.amg_id,
    balance: Number(row.balance || 0),
    totalDeposits: Number(row.total_deposits || 0),
    totalSpent: Number(row.total_spent || 0),
    createdAt: row.created_at,
  };
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  await initDB();
  const { fullName, email, phone, password } = req.body;
  if (!fullName || !email || !phone || !password) {
    return res.status(400).json({ error: 'All fields are required' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }
  const emailKey = String(email).toLowerCase().trim();
  const pool = getPool();

  try {
    const existing = await pool.query('SELECT * FROM users WHERE email = $1', [emailKey]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'Email already registered. Please login.' });
    }
    const id = `user-${Date.now()}`;
    const amgId = `AMG2026${String(Date.now()).slice(-5)}`;
    const hashed = hashPassword(password);

    const result = await pool.query(
      'INSERT INTO users (id, full_name, email, phone, password, amg_id, balance) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [id, fullName.trim(), emailKey, String(phone).trim(), hashed, amgId, 0]
    );

    const user = mapUser(result.rows[0]);
    const token = makeToken(user);
    res.status(201).json({ success: true, message: 'Account created', token, user: safeUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Register failed. Try again.' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  await initDB();
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const emailKey = String(email).toLowerCase().trim();
  const pool = getPool();

  try {
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [emailKey]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'No account found with this email. Please register.' });
    }
    const row = result.rows[0];
    if (!checkPassword(password, row.password)) {
      return res.status(401).json({ error: 'Wrong password. Try again.' });
    }
    const user = mapUser(row);
    const token = makeToken(user);
    res.json({ success: true, message: 'Login successful', token, user: safeUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed. Try again.' });
  }
});

// GET /api/auth/me
router.get('/me', authRequired, async (req, res) => {
  await initDB();
  // If token is demo fallback, don't return demo user anymore
  if (!req.user?.email || req.user.email === 'demo@amg.com') {
    // Try to find real user from token, if token was real
    if (req.user?.id && req.user.id !== 'demo-user') {
      const pool = getPool();
      const result = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
      if (result.rows.length > 0) {
        return res.json({ success: true, user: safeUser(mapUser(result.rows[0])) });
      }
    }
    return res.status(401).json({ error: 'Not logged in' });
  }
  try {
    const pool = getPool();
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [String(req.user.email).toLowerCase()]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }
    res.json({ success: true, user: safeUser(mapUser(result.rows[0])) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to load user' });
  }
});

export default router;