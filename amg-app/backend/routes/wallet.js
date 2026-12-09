import express from 'express';
import { authRequired } from '../lib/auth.js';
import { getPool, initDB } from '../lib/db.js';

const router = express.Router();

async function getUserByToken(req) {
  await initDB();
  const pool = getPool();
  if (req.user?.email && req.user.email !== 'demo@amg.com') {
    const r = await pool.query('SELECT * FROM users WHERE email = $1', [String(req.user.email).toLowerCase()]);
    if (r.rows.length > 0) return r.rows[0];
  }
  if (req.user?.id && req.user.id !== 'demo-user') {
    const r = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (r.rows.length > 0) return r.rows[0];
  }
  return null;
}

// GET /api/wallet/me
router.get('/me', authRequired, async (req, res) => {
  const userRow = await getUserByToken(req);
  if (!userRow) return res.status(401).json({ error: 'Not logged in' });
  res.json({
    balance: Number(userRow.balance || 0),
    totalDeposits: Number(userRow.total_deposits || 0),
    totalSpent: Number(userRow.total_spent || 0),
    currency: 'GHS'
  });
});

// POST /api/wallet/withdraw
router.post('/withdraw', authRequired, async (req, res) => {
  const { amount, phone } = req.body;
  const numAmount = Number(amount);
  if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Enter a valid amount' });
  if (!phone || String(phone).length < 9) return res.status(400).json({ error: 'Enter a valid MoMo number' });

  const userRow = await getUserByToken(req);
  if (!userRow) return res.status(401).json({ error: 'Not logged in' });
  if (numAmount > Number(userRow.balance)) return res.status(400).json({ error: 'Insufficient balance' });

  const pool = getPool();
  const newBalance = Number(userRow.balance) - numAmount;
  const newSpent = Number(userRow.total_spent || 0) + numAmount;
  await pool.query('UPDATE users SET balance = $1, total_spent = $2 WHERE id = $3', [newBalance, newSpent, userRow.id]);
  await pool.query(
    'INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [`txn-${Date.now()}`, userRow.id, 'withdraw', 'Wallet Withdrawal', `To ${phone}`, `AMG-WDL-${String(Date.now()).slice(-6)}`, -numAmount, 'pending']
  );
  res.json({ success: true, message: `Withdrawal of GH₵ ${numAmount.toFixed(2)} to ${phone} requested.`, balance: newBalance });
});

// POST /api/wallet/credit - internal after Paystack top-up
router.post('/credit', async (req, res) => {
  await initDB();
  const { userId, email, amount, reference } = req.body;
  const numAmount = Number(amount) || 0;
  const pool = getPool();
  let row = null;
  if (email) {
    const r = await pool.query('SELECT * FROM users WHERE email = $1', [String(email).toLowerCase()]);
    if (r.rows.length > 0) row = r.rows[0];
  }
  if (!row && userId) {
    const r = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
    if (r.rows.length > 0) row = r.rows[0];
  }
  if (!row) return res.status(404).json({ error: 'User not found' });
  const newBalance = Number(row.balance) + numAmount;
  const newDeposits = Number(row.total_deposits || 0) + numAmount;
  await pool.query('UPDATE users SET balance = $1, total_deposits = $2 WHERE id = $3', [newBalance, newDeposits, row.id]);
  await pool.query(
    'INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [`txn-${Date.now()}`, row.id, 'deposit', 'Wallet Funding', 'Mobile Money Deposit', reference || `AMG-WAL-${String(Date.now()).slice(-6)}`, numAmount, 'success']
  );
  res.json({ success: true, balance: newBalance });
});

export default router;