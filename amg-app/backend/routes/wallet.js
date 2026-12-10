// backend/routes/wallet.js - FIXED - /credit DELETED (free-money hole closed)
// ONLY job: get wallet balance, withdraw to MoMo (as pending request)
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
// Creates a PENDING request. Does NOT deduct balance.
// Old code deducted balance instantly but never sent MoMo - money disappeared.
// Now: admin pays MoMo manually, then deducts. Balance stays safe until paid.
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
    // NO balance deduction here on purpose - see comment above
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
      message: `Withdrawal of GH₵ ${numAmount.toFixed(2)} to ${phone} requested. Admin will send MoMo shortly.`,
      balance: Number(user.balance),
    });
  } catch (e) {
    console.error('Withdraw error:', e.message);
    res.status(500).json({ error: 'Withdrawal failed. Try again.' });
  }
});

// POST /api/wallet/credit - DELETED ON PURPOSE
// Old code had NO auth - anyone could call { email, amount: 10000 }
// and give themselves free money with no payment.
// Wallet is now ONLY credited via Paystack verify in routes/paystack.js
// Do NOT add this endpoint back.

export default router;