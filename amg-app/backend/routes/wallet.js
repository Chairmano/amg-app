// backend/routes/wallet.js
// ONLY job: get wallet balance, withdraw to MoMo
import express from 'express';
import { authRequired } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

// Helper: get the logged-in user from DB
async function getMyUser(req) {
  await initDB();
  const result = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  return result.rows[0] || null;
}

// GET /api/wallet/me
router.get('/me', authRequired, async (req, res) => {
  const user = await getMyUser(req);
  if (!user) {
    return res.status(401).json({ error: 'User not found' });
  }

  res.json({
    balance: Number(user.balance || 0),
    totalDeposits: Number(user.total_deposits || 0),
    totalSpent: Number(user.total_spent || 0),
    currency: 'GHS',
  });
});

// POST /api/wallet/withdraw
router.post('/withdraw', authRequired, async (req, res) => {
  const { amount, phone } = req.body;
  const numAmount = Number(amount);

  if (!numAmount || numAmount <= 0) {
    return res.status(400).json({ error: 'Enter a valid amount' });
  }
  if (!phone || String(phone).length < 9) {
    return res.status(400).json({ error: 'Enter a valid MoMo number' });
  }

  const user = await getMyUser(req);
  if (!user) {
    return res.status(401).json({ error: 'User not found' });
  }

  if (numAmount > Number(user.balance)) {
    return res.status(400).json({ error: 'Insufficient balance' });
  }

  try {
    const newBalance = Number(user.balance) - numAmount;
    const newSpent = Number(user.total_spent || 0) + numAmount;

    await query(
      'UPDATE users SET balance = $1, total_spent = $2 WHERE id = $3',
      [newBalance, newSpent, user.id]
    );

    await query(
      `INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        `txn-${Date.now()}`,
        user.id,
        'withdraw',
        'Wallet Withdrawal',
        `To ${phone}`,
        `AMG-WDL-${String(Date.now()).slice(-6)}`,
        -numAmount,
        'pending',
      ]
    );

    res.json({
      success: true,
      message: `Withdrawal of GH₵ ${numAmount.toFixed(2)} to ${phone} requested.`,
      balance: newBalance,
    });
  } catch (e) {
    console.error('Withdraw error:', e.message);
    res.status(500).json({ error: 'Withdrawal failed. Try again.' });
  }
});

// POST /api/wallet/credit
// ONLY used by paystack after a successful payment
// Not used by frontend directly
router.post('/credit', async (req, res) => {
  await initDB();

  const { userId, email, amount, reference } = req.body;
  const numAmount = Number(amount) || 0;

  if (numAmount <= 0) {
    return res.status(400).json({ error: 'Invalid amount' });
  }

  try {
    let user = null;

    if (email) {
      const r = await query('SELECT * FROM users WHERE email = $1', [String(email).toLowerCase()]);
      if (r.rows.length > 0) user = r.rows[0];
    }
    if (!user && userId) {
      const r = await query('SELECT * FROM users WHERE id = $1', [userId]);
      if (r.rows.length > 0) user = r.rows[0];
    }
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const newBalance = Number(user.balance) + numAmount;
    const newDeposits = Number(user.total_deposits || 0) + numAmount;

    await query(
      'UPDATE users SET balance = $1, total_deposits = $2 WHERE id = $3',
      [newBalance, newDeposits, user.id]
    );

    await query(
      `INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        `txn-${Date.now()}`,
        user.id,
        'deposit',
        'Wallet Funding',
        'Mobile Money Deposit',
        reference || `AMG-WAL-${String(Date.now()).slice(-6)}`,
        numAmount,
        'success',
      ]
    );

    res.json({ success: true, balance: newBalance });
  } catch (e) {
    console.error('Credit error:', e.message);
    res.status(500).json({ error: 'Credit failed' });
  }
});

export default router;