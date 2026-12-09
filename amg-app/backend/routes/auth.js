import express from 'express';
import { hashPassword, checkPassword, makeToken, safeUser, authRequired } from '../lib/auth.js';

const router = express.Router();

// In-memory users - shared across server (Render keeps it while Live)
// NOTE: If Render restarts, users reset. Later we move to Postgres.
const users = new Map();
let userCounter = 1;

// Seed demo user so you can test immediately
// Email: demo@amg.com / Password: demo1234
if (!users.has('demo@amg.com')) {
  users.set('demo@amg.com', {
    id: 'user-1',
    fullName: 'Kofi Mensah',
    email: 'demo@amg.com',
    phone: '0551234567',
    password: hashPassword('demo1234'),
    amgId: 'AMG202600001',
    balance: 250.00,
    createdAt: new Date().toISOString()
  });
  userCounter = 2;
}

// POST /api/auth/register
router.post('/register', (req, res) => {
  const { fullName, email, phone, password } = req.body;

  if (!fullName || !email || !phone || !password) {
    return res.status(400).json({ error: 'All fields are required' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }

  const emailKey = String(email).toLowerCase().trim();
  if (users.has(emailKey)) {
    return res.status(400).json({ error: 'Email already registered. Please login.' });
  }

  const user = {
    id: `user-${userCounter++}`,
    fullName: fullName.trim(),
    email: emailKey,
    phone: String(phone).trim(),
    password: hashPassword(password),
    amgId: `AMG2026${String(userCounter).padStart(5, '0')}`,
    balance: 0,
    createdAt: new Date().toISOString()
  };

  users.set(emailKey, user);
  const token = makeToken(user);

  res.status(201).json({
    success: true,
    message: 'Account created successfully',
    token,
    user: safeUser(user)
  });
});

// POST /api/auth/login
router.post('/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const emailKey = String(email).toLowerCase().trim();
  const user = users.get(emailKey);

  if (!user) {
    return res.status(401).json({ error: 'No account found with this email. Please register.' });
  }

  if (!checkPassword(password, user.password)) {
    return res.status(401).json({ error: 'Wrong password. Try again.' });
  }

  const token = makeToken(user);
  res.json({
    success: true,
    message: 'Login successful',
    token,
    user: safeUser(user)
  });
});

// GET /api/auth/me - Get logged in user
router.get('/me', authRequired, (req, res) => {
  // authRequired gives us req.user with id/email
  const emailKey = String(req.user.email || '').toLowerCase();
  const user = users.get(emailKey);
  if (!user) {
    return res.json({ success: true, user: req.user });
  }
  res.json({ success: true, user: safeUser(user) });
});

// Export users map so other routes can use it if needed
export { users };
export default router;