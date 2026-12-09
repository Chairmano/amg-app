// backend/routes/paystack.js
// ONLY job: start Paystack payment + verify Paystack payment
import express from 'express';
import { authRequired } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

const PAYSTACK_SECRET = process.env.PAYSTACK_SECRET_KEY || '';
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://amg-app-frontend.vercel.app';

// POST /api/paystack/init
// Body: { amount, phone, service, bundle }
// Returns: { authorization_url, reference }
router.post('/init', authRequired, async (req, res) => {
  await initDB();

  const { amount, phone, service, bundle } = req.body;
  const numAmount = Number(amount);

  if (!PAYSTACK_SECRET) {
    return res.status(500).json({ error: 'Paystack not configured on server' });
  }
  if (!numAmount || numAmount <= 0) {
    return res.status(400).json({ error: 'Enter a valid amount' });
  }

  const reference = `AMG-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  try {
    // Save pending payment first
    await query(
      `INSERT INTO pending_payments (reference, user_id, email, phone, amount, service, bundle, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        reference,
        req.user.id,
        req.user.email,
        phone || '',
        numAmount,
        service || 'wallet',
        JSON.stringify(bundle || {}),
        'pending',
      ]
    );

    // Ask Paystack for payment link
    const payRes = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PAYSTACK_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: req.user.email,
        amount: Math.round(numAmount * 100), // pesewas
        reference,
        callback_url: `${FRONTEND_URL}/wallet.html?paystack=verify&reference=${reference}`,
        metadata: {
          userId: req.user.id,
          phone: phone || '',
          service: service || 'wallet',
        },
      }),
    });

    const data = await payRes.json();

    if (!data.status) {
      return res.status(400).json({ error: data.message || 'Paystack init failed' });
    }

    res.json({
      success: true,
      authorization_url: data.data.authorization_url,
      reference: data.data.reference,
    });
  } catch (e) {
    console.error('Paystack init error:', e.message);
    res.status(500).json({ error: 'Failed to start payment' });
  }
});

// GET /api/paystack/verify/:reference
// Called after user pays. Verifies with Paystack, then credits wallet.
router.get('/verify/:reference', authRequired, async (req, res) => {
  await initDB();

  const { reference } = req.params;

  if (!PAYSTACK_SECRET) {
    return res.status(500).json({ error: 'Paystack not configured on server' });
  }

  try {
    // Find pending payment
    const pending = await query(
      'SELECT * FROM pending_payments WHERE reference = $1',
      [reference]
    );

    if (pending.rows.length === 0) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    const row = pending.rows[0];

    // Already credited?
    if (row.status === 'done') {
      return res.json({ success: true, message: 'Payment already verified', amount: Number(row.amount) });
    }

    // Verify with Paystack
    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET}` },
    });
    const data = await verifyRes.json();

    if (!data.status || data.data.status !== 'success') {
      return res.status(400).json({ error: 'Payment not successful yet' });
    }

    const paidAmount = Number(data.data.amount) / 100;

    // Credit wallet
    const userRes = await query('SELECT * FROM users WHERE id = $1', [row.user_id]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = userRes.rows[0];
    const newBalance = Number(user.balance) + paidAmount;
    const newDeposits = Number(user.total_deposits || 0) + paidAmount;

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
        'Paystack / Mobile Money',
        reference,
        paidAmount,
        'success',
      ]
    );

    await query(
      "UPDATE pending_payments SET status = 'done' WHERE reference = $1",
      [reference]
    );

    res.json({
      success: true,
      message: `GH₵ ${paidAmount.toFixed(2)} added to your wallet`,
      balance: newBalance,
      amount: paidAmount,
    });
  } catch (e) {
    console.error('Paystack verify error:', e.message);
    res.status(500).json({ error: 'Verification failed. Try again.' });
  }
});

export default router;