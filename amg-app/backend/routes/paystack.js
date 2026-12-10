// backend/routes/paystack.js
// Jobs: init guest payments (data/airtime), verify ALL payments
// Wallet top-ups go through wallet.js /topup, NOT here

import express from 'express';
import crypto from 'crypto';
import { query, withTransaction } from '../lib/db.js';
import { authRequired } from '../lib/auth.js';
import { paystackInit, paystackVerify } from '../lib/paystack.js';

const router = express.Router();

const FRONTEND_URL = (process.env.FRONTEND_URL || 'https://amg-app-frontend.vercel.app').replace(/\/+$/, '');

function toPesewas(amount) {
  return Math.round(Number(amount) * 100);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// --------------------------------------------------
// INITIALIZE - guest data / airtime only
// Wallet MUST use POST /api/wallet/topup
// --------------------------------------------------
router.post('/init', async (req, res) => {
  try {
    const { amount, amountGHS, email, phone, service, purpose, bundle, network } = req.body || {};
    const numAmount = Number(amount ?? amountGHS);

    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Enter a valid payment amount.' });
    }

    const roundedAmount = toPesewas(numAmount) / 100;
    if (roundedAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Payment amount is too small.' });
    }

    const normService = String(service || purpose || 'data').trim().toLowerCase();

    // Block wallet here - wallet has its own secure route
    if (['wallet', 'topup', 'top-up', 'deposit'].includes(normService)) {
      return res.status(400).json({
        success: false,
        message: 'Use wallet top-up for funding your wallet.',
      });
    }

    // Guest = no auto-link. Only logged-in user gets user_id
    let userId = req.user?.id || null;
    let userEmail = String(email || '').trim().toLowerCase();
    let userPhone = String(phone || '').trim();

    if (!userEmail || !isValidEmail(userEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
    }

    const reference = `AMG-${crypto.randomUUID()}`;
    const callbackUrl = `${FRONTEND_URL}/verify.html?ref=${encodeURIComponent(reference)}`;

    await query(
      `INSERT INTO pending_payments (reference, user_id, email, phone, amount, service, bundle, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')`,
      [reference, userId, userEmail, userPhone, roundedAmount, normService, bundle == null ? null : JSON.stringify(bundle)]
    );

    try {
      const initialized = await paystackInit({
        email: userEmail,
        amountGHS: roundedAmount,
        reference,
        callback_url: callbackUrl,
        metadata: { userId, phone: userPhone, service: normService, network: network || '' },
      });

      if (!initialized.authorization_url) throw new Error('No authorization_url');

      return res.json({
        success: true,
        authorization_url: initialized.authorization_url,
        reference: initialized.reference || reference,
      });
    } catch (e) {
      await query(
        `UPDATE pending_payments SET status = 'init_failed' WHERE reference = $1 AND status = 'pending'`,
        [reference]
      );
      console.error('Paystack init error:', e.message);
      return res.status(502).json({ success: false, message: 'Could not initialize payment. Try again.' });
    }
  } catch (e) {
    console.error('Paystack init error:', e);
    return res.status(500).json({ success: false, message: 'Could not start payment.' });
  }
});

// --------------------------------------------------
// VERIFY - credits wallet OR records service payment
// --------------------------------------------------
async function handleVerify(req, res) {
  const reference = req.params.reference || req.body?.reference || req.body?.ref;

  if (!reference || typeof reference !== 'string') {
    return res.status(400).json({ success: false, message: 'Payment reference is required.' });
  }

  try {
    const pendingResult = await query(
      `SELECT * FROM pending_payments WHERE reference = $1 LIMIT 1`,
      [reference]
    );

    if (!pendingResult.rows.length) {
      return res.status(404).json({ success: false, message: 'Payment reference was not found.' });
    }

    const pending = pendingResult.rows[0];

    if (pending.status === 'done') {
      return res.json({ success: true, alreadyVerified: true, message: 'This payment has already been processed.', reference });
    }
    if (pending.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'This payment is not available for verification.' });
    }

    // Verify directly with Paystack - never trust frontend
    const verified = await paystackVerify(reference);

    if (!verified.paid) {
      return res.status(400).json({
        success: false,
        message: `Payment is not successful. Paystack status: ${verified.paystackStatus}`,
      });
    }

    if (verified.reference !== reference) {
      return res.status(400).json({ success: false, message: 'Payment reference does not match.' });
    }

    // --- CURRENCY CHECK - NEW ---
    // Paystack must return GHS, not NGN / USD / KES
    if (verified.currency && String(verified.currency).toUpperCase() !== 'GHS') {
      console.error('Paystack currency mismatch:', { reference, currency: verified.currency });
      return res.status(400).json({ success: false, message: 'Payment currency must be GHS.' });
    }

    // --- AMOUNT CHECK ---
    const expectedPesewas = toPesewas(pending.amount);
    const paidPesewas = toPesewas(verified.amountGHS);

    if (!Number.isFinite(expectedPesewas) || expectedPesewas <= 0 || paidPesewas !== expectedPesewas) {
      console.error('Paystack amount mismatch:', { reference, expectedPesewas, paidPesewas });
      return res.status(400).json({ success: false, message: 'Verified amount does not match requested amount.' });
    }

    const paidAmount = paidPesewas / 100;
    const normService = String(pending.service || 'wallet').toLowerCase();

    // --- ATOMIC CREDIT ---
    const result = await withTransaction(async (client) => {
      const locked = await client.query(
        `SELECT * FROM pending_payments WHERE reference = $1 FOR UPDATE`,
        [reference]
      );
      if (!locked.rows.length) throw Object.assign(new Error('Not found'), { status: 404 });

      const row = locked.rows[0];
      if (row.status === 'done') return { alreadyVerified: true };
      if (row.status !== 'pending') throw Object.assign(new Error('Not pending'), { status: 400 });

      if (normService === 'wallet') {
        if (!row.user_id) throw new Error('Wallet payment has no user.');

        const userRes = await client.query(
          `SELECT id FROM users WHERE id = $1 FOR UPDATE`,
          [row.user_id]
        );
        if (!userRes.rows.length) throw new Error('Wallet user not found.');

        const updated = await client.query(
          `UPDATE users SET balance = COALESCE(balance, 0) + $1, total_deposits = COALESCE(total_deposits, 0) + $1 WHERE id = $2 RETURNING balance`,
          [paidAmount, row.user_id]
        );

        await client.query(
          `INSERT INTO transactions (id, user_id, type, amount, status, reference, created_at)
           VALUES ($1, $2, 'deposit', $3, 'success', $4, NOW())`,
          [crypto.randomUUID(), row.user_id, paidAmount, reference]
        );

        await client.query(`UPDATE pending_payments SET status = 'done' WHERE reference = $1`, [reference]);

        return { wallet: true, balance: Number(updated.rows[0].balance) };
      }

      // Other services - record only, no wallet credit
      if (row.user_id) {
        await client.query(
          `INSERT INTO transactions (id, user_id, type, amount, status, reference, created_at)
           VALUES ($1, $2, $3, $4, 'success', $5, NOW())`,
          [crypto.randomUUID(), row.user_id, normService, -paidAmount, reference]
        );
      }

      await client.query(`UPDATE pending_payments SET status = 'done' WHERE reference = $1`, [reference]);
      return { wallet: false };
    });

    if (result.alreadyVerified) {
      return res.json({ success: true, alreadyVerified: true, message: 'This payment has already been processed.', reference });
    }

    if (result.wallet) {
      return res.json({
        success: true,
        message: 'Wallet funded successfully.',
        reference,
        amount: paidAmount,
        balance: result.balance,
      });
    }

    return res.json({
      success: true,
      message: 'Payment confirmed successfully.',
      reference,
      amount: paidAmount,
      service: normService,
    });
  } catch (e) {
    console.error('Verify error:', e);
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    return res.status(500).json({ success: false, message: 'Could not verify payment.' });
  }
}

router.get('/verify/:reference', handleVerify);
router.get('/verify', handleVerify);
router.post('/verify', handleVerify);

export default router;