// backend/routes/wallet.js
// Jobs: balance, topup (Paystack), withdraw

import express from 'express';
import crypto from 'crypto';
import { authRequired } from '../lib/auth.js';
import { query, withTransaction } from '../lib/db.js';
import { paystackInit } from '../lib/paystack.js';

const router = express.Router();

const FRONTEND_URL = (process.env.FRONTEND_URL || 'https://amg-app-frontend.vercel.app').replace(/\/+$/, '');

const MAX_TOPUP = 50000; // GH₵ 50,000 per top-up
const MAX_WITHDRAW = 50000;
const MIN_AMOUNT = 1; // GH₵ 1

function isValidAmount(n) {
  return (
    Number.isFinite(n) &&
    n >= MIN_AMOUNT &&
    Math.round(n * 100) === n * 100 // max 2 decimals
  );
}

function isValidGhanaPhone(p) {
  return /^(?:\+233|0)\d{9}$/.test(String(p || '').replace(/[\s-]/g, ''));
}

// --------------------------------------------------
// GET BALANCE
// --------------------------------------------------
router.get('/balance', authRequired, async (req, res) => {
  try {
    const result = await query(
      `SELECT balance, total_deposits, total_spent FROM users WHERE id = $1 LIMIT 1`,
      [req.user.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const u = result.rows[0];
    return res.json({
      success: true,
      balance: Number(u.balance || 0),
      totalDeposits: Number(u.total_deposits || 0),
      totalSpent: Number(u.total_spent || 0),
    });
  } catch (e) {
    console.error('Balance error:', e);
    return res.status(500).json({ success: false, message: 'Could not load balance.' });
  }
});

// --------------------------------------------------
// TOP-UP - creates Paystack payment, does NOT credit yet
// Credit happens ONLY in paystack.js /verify after Paystack confirms
// --------------------------------------------------
router.post('/topup', authRequired, async (req, res) => {
  try {
    const { amount, amountGHS, email } = req.body || {};
    const numAmount = Number(amount ?? amountGHS);

    if (!isValidAmount(numAmount)) {
      return res.status(400).json({ success: false, message: 'Enter a valid amount (min GH₵1, max 2 decimals).' });
    }
    if (numAmount > MAX_TOPUP) {
      return res.status(400).json({ success: false, message: `Top-up cannot exceed GH₵${MAX_TOPUP.toLocaleString()}.` });
    }

    // Always use DB email - never trust frontend email
    const userResult = await query(
      `SELECT id, email, phone FROM users WHERE id = $1 LIMIT 1`,
      [req.user.id]
    );
    if (!userResult.rows.length) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const user = userResult.rows[0];
    const userEmail = user.email || email;

    const reference = `AMG-${crypto.randomUUID()}`;
    const roundedAmount = Math.round(numAmount * 100) / 100;

    await query(
      `INSERT INTO pending_payments (reference, user_id, email, phone, amount, service, bundle, status)
       VALUES ($1, $2, $3, $4, $5, 'wallet', NULL, 'pending')`,
      [reference, user.id, userEmail, user.phone || '', roundedAmount]
    );

    try {
      const initialized = await paystackInit({
        email: userEmail,
        amountGHS: roundedAmount,
        reference,
        callback_url: `${FRONTEND_URL}/wallet.html?reference=${encodeURIComponent(reference)}`,
        metadata: { userId: user.id, phone: user.phone || '', service: 'wallet' },
      });

      if (!initialized.authorization_url) throw new Error('No authorization_url');

      return res.json({
        success: true,
        authorization_url: initialized.authorization_url,
        reference,
      });
    } catch (e) {
      await query(
        `UPDATE pending_payments SET status = 'init_failed' WHERE reference = $1 AND status = 'pending'`,
        [reference]
      );
      console.error('Topup init error:', e.message);
      return res.status(502).json({ success: false, message: 'Could not start payment. Try again.' });
    }
  } catch (e) {
    console.error('Topup error:', e);
    return res.status(500).json({ success: false, message: 'Top-up failed. Try again.' });
  }
});

// --------------------------------------------------
// WITHDRAW - deducts balance, marks pending for admin
// --------------------------------------------------
router.post('/withdraw', authRequired, async (req, res) => {
  const { amount, phone, network, momoNumber } = req.body || {};
  const numAmount = Number(amount);
  const phoneNumber = String(phone || momoNumber || '').trim();

  if (!isValidAmount(numAmount)) {
    return res.status(400).json({ success: false, message: 'Enter a valid amount (min GH₵1).' });
  }
  if (numAmount > MAX_WITHDRAW) {
    return res.status(400).json({ success: false, message: `Withdraw cannot exceed GH₵${MAX_WITHDRAW.toLocaleString()}.` });
  }
  if (!isValidGhanaPhone(phoneNumber)) {
    return res.status(400).json({ success: false, message: 'Enter a valid Ghana MoMo number.' });
  }

  try {
    const result = await withTransaction(async (client) => {
      const userResult = await client.query(
        `SELECT id, balance FROM users WHERE id = $1 FOR UPDATE`,
        [req.user.id]
      );
      if (!userResult.rows.length) {
        throw Object.assign(new Error('User not found'), { status: 404 });
      }

      const balance = Number(userResult.rows[0].balance || 0);
      if (numAmount > balance) {
        throw Object.assign(new Error('Insufficient balance.'), { status: 400 });
      }

      const updated = await client.query(
        `UPDATE users SET balance = COALESCE(balance, 0) - $1 WHERE id = $2 RETURNING balance`,
        [numAmount, req.user.id]
      );

      const reference = `AMG-WD-${crypto.randomUUID()}`;

      await client.query(
        `INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status, created_at)
         VALUES ($1, $2, 'withdraw', $3, $4, $5, $6, 'pending', NOW())`,
        [crypto.randomUUID(), req.user.id, 'Withdrawal', `To ${phoneNumber}`, reference, -numAmount]
      );

      return { balance: Number(updated.rows[0].balance), reference };
    });

    return res.json({
      success: true,
      message: 'Withdrawal request received - pending approval.',
      balance: result.balance,
      reference: result.reference,
      status: 'pending',
    });
  } catch (e) {
    console.error('Withdraw error:', e);
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    return res.status(500).json({ success: false, message: 'Withdrawal failed. Try again.' });
  }
});

export default router;