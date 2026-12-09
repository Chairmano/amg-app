// backend/routes/auth.js
import express from 'express';
import { findUserByEmail, createUser } from '../lib/db.js';
import { hashPassword, checkPassword, makeToken, safeUser } from '../lib/auth.js';
const router = express.Router();

router.post('/register', async (req, res) => {
  const { fullName, email, phone, password } = req.body;
  if (!fullName || !email || !phone || !password) return res.status(400).json({ error: 'Fill all fields' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be 6+ characters' });
  if (findUserByEmail(email)) return res.status(400).json({ error: 'Email already registered, login instead' });
  const user = {
    id: 'u_' + Date.now(),
    fullName, email, phone,
    passwordHash: await hashPassword(password),
    amgId: 'AMG' + Date.now().toString().slice(-6),
    createdAt: Date.now()
  };
  createUser(user);
  res.json({ token: makeToken(user), user: safeUser(user) });
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const user = findUserByEmail(email || '');
  if (!user) return res.status(400).json({ error: 'Account not found, sign up first' });
  const ok = await checkPassword(password, user.passwordHash);
  if (!ok) return res.status(400).json({ error: 'Wrong password' });
  res.json({ token: makeToken(user), user: safeUser(user) });
});

export default router;
