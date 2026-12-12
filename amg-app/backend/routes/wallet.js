
// backend/routes/wallet.js
// Jobs: balance, topup (Paystack), withdraw

import express from 'express';
import crypto from 'crypto';
import { authRequired } from '../lib/auth.js';
import { query, withTransaction } from '../lib/db.js';
import { paystackInit } from '../lib/paystack.js';

const router = express.Router();

const FRONTEND_URL = (
  process.env.FRONTEND_URL ||
  'https://amg-app-frontend.vercel.app'
).replace(/\/+$/, '');

const MAX_TOPUP = 50000;
const MAX_WITHDRAW = 50000;
const MIN_AMOUNT = 1;

function isValidAmount(n) {
  return (
    Number.isFinite(n) &&
    n >= MIN_AMOUNT &&
    Math.round(n * 100) === n * 100
  );
}

function normalizePhone(phone) {
  return String(phone || '')
    .trim()
    .replace(/[\s-]/g, '');
}

function isValidGhanaPhone(phone) {
  return /^(?:\+233|0)\d{9}$/.test(phone);
}

function normalizeNetwork(network) {
  const value = String(network || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/_/g, '');

  const aliases = {
    MTN: 'MTN',
    YELLO: 'MTN',
    TELECEL: 'TELECEL',
    VODAFONE: 'TELECEL',
    ATL: 'AT_PREMIUM',
    AIRTELTIGO: 'AT_PREMIUM',
    AT: 'AT_PREMIUM',
    ATPREMIUM: 'AT_PREMIUM',
  };

  return aliases[value] || null;
}

// --------------------------------------------------
// GET BALANCE
// --------------------------------------------------

router.get('/balance', authRequired, async (req, res) => {
  try {
    const result = await query(
      `SELECT balance, total_deposits, total_spent
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    const user = result.rows[0];

    return res.json({
      success: true,
      balance: Number(user.balance || 0),
      totalDeposits: Number(user.total_deposits || 0),
      totalSpent: Number(user.total_spent || 0),
    });

  } catch (error) {
    console.error('Balance error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not load balance.'
    });
  }
});

// --------------------------------------------------
// TOP-UP
// --------------------------------------------------

router.post('/topup', authRequired, async (req, res) => {
  try {
    const { amount, amountGHS, email } = req.body || {};
    const numAmount = Number(amount ?? amountGHS);

    if (!isValidAmount(numAmount)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid amount (min GH₵1, max 2 decimals).'
      });
    }

    if (numAmount > MAX_TOPUP) {
      return res.status(400).json({
        success: false,
        message: `Top-up cannot exceed GH₵${MAX_TOPUP.toLocaleString()}.`
      });
    }

    const userResult = await query(
      `SELECT id, email, phone
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [req.user.id]
    );

    if (!userResult.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    const user = userResult.rows[0];
    const userEmail = user.email || email;

    const reference = `AMG-${crypto.randomUUID()}`;
    const roundedAmount = Math.round(numAmount * 100) / 100;

    await query(
      `INSERT INTO pending_payments
       (reference, user_id, email, phone, amount, service, bundle, status)
       VALUES ($1, $2, $3, $4, $5, 'wallet', NULL, 'pending')`,
      [
        reference,
        user.id,
        userEmail,
        user.phone || '',
        roundedAmount
      ]
    );

    try {
      const initialized = await paystackInit({
        email: userEmail,
        amountGHS: roundedAmount,
        reference,
        callback_url:
          `${FRONTEND_URL}/wallet.html?reference=${encodeURIComponent(reference)}`,
        metadata: {
          userId: user.id,
          phone: user.phone || '',
          service: 'wallet'
        },
      });

      if (!initialized.authorization_url) {
        throw new Error('No authorization_url');
      }

      return res.json({
        success: true,
        authorization_url: initialized.authorization_url,
        reference,
      });

    } catch (error) {
      await query(
        `UPDATE pending_payments
         SET status = 'init_failed'
         WHERE reference = $1
         AND status = 'pending'`,
        [reference]
      );

      console.error('Topup init error:', error.message);

      return res.status(502).json({
        success: false,
        message: 'Could not start payment. Try again.'
      });
    }

  } catch (error) {
    console.error('Topup error:', error);

    return res.status(500).json({
      success: false,
      message: 'Top-up failed. Try again.'
    });
  }
});

// --------------------------------------------------
// WITHDRAW
// Customer requests withdrawal.
// Admin approval is required before payout.
// --------------------------------------------------

router.post('/withdraw', authRequired, async (req, res) => {
  const { amount, phone, network, momoNumber } = req.body || {};

  const numAmount = Number(amount);
  const phoneNumber = normalizePhone(phone || momoNumber);
  const withdrawalNetwork = normalizeNetwork(network);

  if (!isValidAmount(numAmount)) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid amount (minimum GH₵1, maximum 2 decimals).'
    });
  }

  if (numAmount > MAX_WITHDRAW) {
    return res.status(400).json({
      success: false,
      message: `Withdrawal cannot exceed GH₵${MAX_WITHDRAW.toLocaleString()}.`
    });
  }

  if (!isValidGhanaPhone(phoneNumber)) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid Ghana Mobile Money number.'
    });
  }

  if (!withdrawalNetwork) {
    return res.status(400).json({
      success: false,
      message: 'Select MTN, Telecel, or AirtelTigo.'
    });
  }

  try {
    const result = await withTransaction(async (client) => {
      // Lock the wallet row so simultaneous requests
      // cannot spend the same balance.
      const userResult = await client.query(
        `SELECT id, balance
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [req.user.id]
      );

      if (!userResult.rows.length) {
        throw Object.assign(
          new Error('User not found.'),
          { status: 404 }
        );
      }

      const balance = Number(userResult.rows[0].balance || 0);

      if (numAmount > balance) {
        throw Object.assign(
          new Error('Insufficient wallet balance.'),
          { status: 400 }
        );
      }

      const updated = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) - $1
         WHERE id = $2
         RETURNING balance`,
        [numAmount, req.user.id]
      );

      const reference = `AMG-WD-${crypto.randomUUID()}`;
      const transactionId = crypto.randomUUID();

      await client.query(
        `INSERT INTO transactions (
          id,
          user_id,
          type,
          title,
          subtitle,
          reference,
          amount,
          status,
          withdrawal_network,
          created_at
        )
        VALUES (
          $1, $2, 'withdrawal', 'Withdrawal',
          $3, $4, $5, 'pending', $6, NOW()
        )`,
        [
          transactionId,
          req.user.id,
          `To ${phoneNumber}`,
          reference,
          -numAmount,
          withdrawalNetwork
        ]
      );

      return {
        balance: Number(updated.rows[0].balance),
        reference,
        transactionId,
        network: withdrawalNetwork,
      };
    });

    return res.json({
      success: true,
      message: 'Withdrawal request received. Waiting for admin approval.',
      balance: result.balance,
      reference: result.reference,
      transactionId: result.transactionId,
      network: result.network,
      status: 'pending',
    });

  } catch (error) {
    console.error('Withdraw error:', error);

    if (error.status) {
      return res.status(error.status).json({
        success: false,
        message: error.message
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Withdrawal failed. Try again.'
    });
  }
});

export default router;
