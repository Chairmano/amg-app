
 // backend/routes/wallet.js
// Jobs: balance, topup (Paystack), withdraw.
//
// Withdrawal policy:
// - Minimum withdrawal: GH₵10
// - Maximum withdrawal: GH₵50,000 per transaction
// - AMG service fee: 1.25%
// - Minimum AMG service fee: GH₵1.25
// - Customer wallet pays withdrawal amount + service fee.
// - Paystack payout sends withdrawal amount only.

import express from 'express';
import crypto from 'crypto';
import { authRequired } from '../lib/auth.js';
import { query, withTransaction } from '../lib/db.js';
import { paystackInit } from '../lib/paystack.js';
import { quotePaystackFee, matchesPaystackQuote } from '../lib/payment-fees.js';
import { verifyGhanaMomoRecipient } from '../lib/hubtel-momo-verification.js';
import { sendPushToAdmins } from '../lib/push.js';

const router = express.Router();

const FRONTEND_URL = (
  process.env.FRONTEND_URL ||
  'https://amg-app-frontend.vercel.app'
).replace(/\/+$/, '');

const MAX_TOPUP = 50000;
const MAX_WITHDRAW = 50000;

const MIN_TOPUP = 1;
const MIN_WITHDRAW = 10;

const WITHDRAWAL_FEE_RATE = 0.0125;
const MIN_WITHDRAWAL_FEE = 1.25;

// --------------------------------------------------
// MONEY HELPERS
// --------------------------------------------------

function toPesewas(amount) {
  return Math.round(Number(amount) * 100);
}

function fromPesewas(amount) {
  return Number((amount / 100).toFixed(2));
}

function isValidAmount(n, minimum) {
  return (
    Number.isFinite(n) &&
    n >= minimum &&
    Math.round(n * 100) === n * 100
  );
}

function calculateWithdrawalFee(amount) {
  const principalPesewas = toPesewas(amount);

  const percentageFeePesewas = Math.round(
    principalPesewas * WITHDRAWAL_FEE_RATE
  );

  const minimumFeePesewas = toPesewas(
    MIN_WITHDRAWAL_FEE
  );

  return fromPesewas(
    Math.max(
      percentageFeePesewas,
      minimumFeePesewas
    )
  );
}

// --------------------------------------------------
// PHONE HELPERS
// --------------------------------------------------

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

    if (!isValidAmount(numAmount, MIN_TOPUP)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid top-up amount. Minimum GH₵1, maximum 2 decimal places.'
      });
    }

    if (numAmount > MAX_TOPUP) {
      return res.status(400).json({
        success: false,
        message: `Top-up cannot exceed GH₵${MAX_TOPUP.toLocaleString()}.`
      });
    }

    const userResult = await query(
      `SELECT id, email, phone, payment_code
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

    if (!userEmail) {
      return res.status(400).json({
        success: false,
        message: 'A valid email address is required for payment.'
      });
    }

    const roundedAmount = fromPesewas(toPesewas(numAmount));
    const quote = quotePaystackFee(roundedAmount);

    // First step: return a transparent quote without creating a pending
    // payment or initializing a Paystack session.
    if (req.body?.preview === true) {
      return res.json({
        success: true,
        preview: true,
        ...quote,
      });
    }

    // The browser sends the total it showed the customer only as a stale-quote
    // check. The server always recalculates and uses its own quote.
    if (
      req.body?.expectedPaymentTotal !== undefined &&
      !matchesPaystackQuote(req.body.expectedPaymentTotal, quote)
    ) {
      return res.status(409).json({
        success: false,
        quoteUpdated: true,
        message: 'The payment total has changed. Review the updated breakdown before continuing.',
        ...quote,
      });
    }

    const reference = `AMG-${crypto.randomUUID()}`;

    await query(
      `INSERT INTO pending_payments
       (
         reference, user_id, email, phone, amount, payment_total,
         paystack_fee_estimate, paystack_fee_rate,
         service, bundle, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'wallet', NULL, 'pending')`,
      [
        reference,
        user.id,
        userEmail,
        user.phone || '',
        roundedAmount,
        quote.paymentTotal,
        quote.paystackFee,
        quote.feeRate,
      ]
    );

    try {
      const initialized = await paystackInit({
        email: userEmail,
        amountGHS: quote.paymentTotal,
        reference,
        callback_url:
          `${FRONTEND_URL}/wallet.html?reference=${encodeURIComponent(reference)}`,
        metadata: {
          userId: user.id,
          phone: user.phone || '',
          amgPaymentCode: user.payment_code || '',
          service: 'wallet',
          principalAmount: roundedAmount,
          paystackFee: quote.paystackFee,
          paymentTotal: quote.paymentTotal,
        },
      });

      if (!initialized.authorization_url) {
        throw new Error('No authorization_url');
      }

      return res.json({
        success: true,
        authorization_url: initialized.authorization_url,
        reference,
        amount: roundedAmount,
        principalAmount: roundedAmount,
        paystackFee: quote.paystackFee,
        feeAdjustment: quote.feeAdjustment,
        feeRecovery: quote.feeRecovery,
        paymentTotal: quote.paymentTotal,
        feeRate: quote.feeRate,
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
// WITHDRAWAL FEE PREVIEW
// --------------------------------------------------

router.post('/withdraw/quote', authRequired, async (req, res) => {
  try {
    const amount = Number(req.body?.amount);

    if (!isValidAmount(amount, MIN_WITHDRAW)) {
      return res.status(400).json({
        success: false,
        message: 'Minimum withdrawal is GH₵10. Enter an amount with no more than 2 decimal places.'
      });
    }

    if (amount > MAX_WITHDRAW) {
      return res.status(400).json({
        success: false,
        message: `Withdrawal cannot exceed GH₵${MAX_WITHDRAW.toLocaleString()}.`
      });
    }

    const withdrawalFee = calculateWithdrawalFee(amount);

    const totalDebit = fromPesewas(
      toPesewas(amount) + toPesewas(withdrawalFee)
    );

    return res.json({
      success: true,
      withdrawalAmount: amount,
      feeRate: '1.25%',
      withdrawalFee,
      totalDebit,
      minimumWithdrawal: MIN_WITHDRAW,
      maximumWithdrawal: MAX_WITHDRAW,
    });

  } catch (error) {
    console.error('Withdrawal quote error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not calculate withdrawal fee.'
    });
  }
});

// --------------------------------------------------
// VERIFY GHANA MOMO RECIPIENT BEFORE WITHDRAWAL
// Network is detected by live wallet registration, not number prefixes.
// --------------------------------------------------
router.post('/withdraw/verify-recipient', authRequired, async (req, res) => {
  try {
    const verified = await verifyGhanaMomoRecipient(req.body?.phone || req.body?.momoNumber);
    return res.json({
      success: true,
      verified: true,
      phone: verified.phone,
      network: verified.network,
      networkLabel: verified.networkLabel,
      recipientName: verified.recipientName,
      verificationProvider: 'Hubtel',
    });
  } catch (error) {
    console.error('MoMo recipient verification failed:', error.message);
    return res.status(error.status || 503).json({
      success: false,
      verified: false,
      code: error.code || 'MOMO_VERIFICATION_FAILED',
      message: error.message || 'Could not verify this Mobile Money recipient.',
    });
  }
});

// --------------------------------------------------
// WITHDRAW
// Customer requests withdrawal.
// Admin approval is required before payout.
// --------------------------------------------------

router.post('/withdraw', authRequired, async (req, res) => {
  const {
    amount,
    phone,
    momoNumber,
  } = req.body || {};

  const numAmount = Number(amount);

  const phoneNumber = normalizePhone(
    phone || momoNumber
  );


  // Validate withdrawal amount.
  if (!isValidAmount(numAmount, MIN_WITHDRAW)) {
    return res.status(400).json({
      success: false,
      message: 'Minimum withdrawal is GH₵10. Enter a valid amount with no more than 2 decimal places.'
    });
  }

  if (numAmount > MAX_WITHDRAW) {
    return res.status(400).json({
      success: false,
      message: `Withdrawal cannot exceed GH₵${MAX_WITHDRAW.toLocaleString()}.`
    });
  }

  // Validate Mobile Money number.
  if (!isValidGhanaPhone(phoneNumber)) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid Ghana Mobile Money number.'
    });
  }

  // Verify the active wallet and detect its actual network. Repeat on
  // submission so a browser cannot spoof an earlier verification response.
  let recipientVerification;
  try {
    recipientVerification = await verifyGhanaMomoRecipient(phoneNumber);
  } catch (verificationError) {
    console.error('Withdrawal recipient verification failed:', verificationError.message);
    return res.status(verificationError.status || 503).json({
      success: false,
      verified: false,
      code: verificationError.code || 'MOMO_VERIFICATION_FAILED',
      message: verificationError.message || 'Could not verify this Mobile Money recipient.'
    });
  }

  // Calculate fee in pesewas to avoid floating-point errors.
  const withdrawalAmount = fromPesewas(
    toPesewas(numAmount)
  );

  const withdrawalFee = calculateWithdrawalFee(
    withdrawalAmount
  );

  const totalDebit = fromPesewas(
    toPesewas(withdrawalAmount) +
    toPesewas(withdrawalFee)
  );

  try {
    const result = await withTransaction(async (client) => {

      // Lock wallet to prevent simultaneous spending.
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

      // First withdrawal is unlocked only after at least one genuine AMG
      // service purchase has been confirmed successful/delivered.
      const purchaseEligibility = await client.query(
        `SELECT 1
         FROM transactions
         WHERE user_id = $1
           AND LOWER(COALESCE(type, '')) IN ('data', 'yello', 'telecel', 'at', 'at_premium', 'wallet_data', 'checker')
           AND LOWER(COALESCE(status, '')) IN ('success', 'successful', 'completed', 'complete', 'delivered')
           AND COALESCE(amount, 0) < 0
         UNION ALL
         SELECT 1
         FROM pending_payments
         WHERE user_id = $1
           AND LOWER(COALESCE(service, '')) IN ('data', 'checker')
           AND LOWER(COALESCE(payment_status, '')) = 'paid'
           AND LOWER(COALESCE(delivery_status, '')) = 'delivered'
         LIMIT 1`,
        [req.user.id]
      );

      if (!purchaseEligibility.rows.length) {
        throw Object.assign(
          new Error('Before your first withdrawal, complete at least one successful AMG purchase (mobile data or a result checker).'),
          { status: 403 }
        );
      }

      // Enforce one withdrawal request per Ghana calendar day. Pending,
      // processing, successful and rejected requests all count; a user cannot
      // bypass the limit by creating another request after rejection.
      const dailyWithdrawal = await client.query(
        `SELECT 1
         FROM transactions
         WHERE user_id = $1
           AND LOWER(COALESCE(type, '')) IN ('withdraw', 'withdrawal')
           AND created_at >= (
             date_trunc('day', NOW() AT TIME ZONE 'Africa/Accra')
             AT TIME ZONE 'Africa/Accra'
           )
           AND created_at < (
             (date_trunc('day', NOW() AT TIME ZONE 'Africa/Accra') + INTERVAL '1 day')
             AT TIME ZONE 'Africa/Accra'
           )
         LIMIT 1`,
        [req.user.id]
      );

      if (dailyWithdrawal.rows.length) {
        throw Object.assign(
          new Error('You can submit only one withdrawal request per day. Please try again tomorrow.'),
          { status: 429 }
        );
      }

      const balance = Number(
        userResult.rows[0].balance || 0
      );

      // Customer must have enough for principal + fee.
      if (
        toPesewas(balance) <
        toPesewas(totalDebit)
      ) {
        throw Object.assign(
          new Error(
            `Insufficient wallet balance. You need GH₵${totalDebit.toFixed(2)} including the GH₵${withdrawalFee.toFixed(2)} AMG service fee.`
          ),
          { status: 400 }
        );
      }

      // Deduct principal and service fee together.
      const updated = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) - $1
         WHERE id = $2
         RETURNING balance`,
        [
          totalDebit,
          req.user.id
        ]
      );

      const reference = `AMG-WD-${crypto.randomUUID()}`;
      const transactionId = crypto.randomUUID();

      // Keep amount as the withdrawal principal.
      // Admin payout must send this amount only.
      // The fee and total debit are stored separately.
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
          withdrawal_fee,
          withdrawal_total_debit,
          provider_response,
          created_at
        )
        VALUES (
          $1,
          $2,
          'withdrawal',
          'Withdrawal',
          $3,
          $4,
          $5,
          'pending',
          $6,
          $7,
          $8,
          $9::jsonb,
          NOW()
        )`,
        [
          transactionId,
          req.user.id,
          `To ${recipientVerification.phone}`,
          reference,
          -withdrawalAmount,
          recipientVerification.network,
          withdrawalFee,
          totalDebit,
          JSON.stringify({
            recipientVerification: {
              provider: recipientVerification.provider,
              name: recipientVerification.recipientName,
              phone: recipientVerification.phone,
              network: recipientVerification.network,
              verifiedAt: recipientVerification.verifiedAt
            }
          })
        ]
      );

      return {
        balance: Number(updated.rows[0].balance),
        reference,
        transactionId,
        network: recipientVerification.network,
        withdrawalAmount,
        withdrawalFee,
        totalDebit,
      };
    });

    // Notify registered admin devices without blocking the withdrawal response.
    sendPushToAdmins({
      title:'New withdrawal request',
      body:'A customer has submitted a withdrawal request for review.',
      url:'/admin/withdrawals.html',
      tag:'amg-withdrawal-'+result.reference
    }).catch(error => console.warn('Admin withdrawal push failed:',error.message));

    return res.json({
      success: true,

      message:
        'Withdrawal request received. Waiting for admin approval.',

      balance: result.balance,

      reference: result.reference,
      transactionId: result.transactionId,

      network: result.network,
      recipientName: recipientVerification.recipientName,
      recipientVerified: true,

      withdrawalAmount: result.withdrawalAmount,
      withdrawalFee: result.withdrawalFee,
      totalDebit: result.totalDebit,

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
