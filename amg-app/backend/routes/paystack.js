
// backend/routes/paystack.js
// Guest Paystack purchases: normal data + WAEC/BECE checkers.
// Wallet top-ups remain in wallet.js /topup.
// Airtime, 890MB Pack and MashUp are intentionally excluded.

import express from 'express';
import crypto from 'node:crypto';
import { query, withTransaction } from '../lib/db.js';
import { paystackInit, paystackVerify } from '../lib/paystack.js';

const router = express.Router();

const FRONTEND_URL = (
  process.env.FRONTEND_URL ||
  'https://amg-app-frontend.vercel.app'
).replace(/\/+$/, '');

const DATAMART_BASE = (
  process.env.DATAMART_BASE ||
  'https://api.datamartgh.shop'
).replace(/\/+$/, '');

const ALLOWED_NETWORKS = ['YELLO', 'TELECEL', 'AT_PREMIUM'];
const ALLOWED_CHECKERS = ['WAEC', 'BECE'];

function toPesewas(amount) {
  return Math.round(Number(amount) * 100);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizePhone(value) {
  let phone = String(value || '').replace(/[\s-]/g, '');

  if (phone.startsWith('+233')) {
    phone = `0${phone.slice(4)}`;
  } else if (phone.startsWith('233')) {
    phone = `0${phone.slice(3)}`;
  }

  return /^0\d{9}$/.test(phone) ? phone : null;
}

function getDataMartHeaders(extra = {}) {
  const apiKey = process.env.DATAMART_API_KEY;

  if (!apiKey) {
    throw new Error('DATAMART_API_KEY is not configured on the server.');
  }

  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': apiKey,
    ...extra,
  };

  if (process.env.DATAMART_API_SECRET) {
    headers['X-API-Secret'] = process.env.DATAMART_API_SECRET;
  }

  return headers;
}

async function dataMartRequest(path, options = {}) {
  const response = await fetch(`${DATAMART_BASE}${path}`, {
    ...options,
    headers: getDataMartHeaders(options.headers || {}),
    signal: AbortSignal.timeout(25000),
  });

  const body = await response.json().catch(() => ({}));

  return {
    ok: response.ok,
    statusCode: response.status,
    body,
  };
}

function getBundleObject(value) {
  if (!value) return {};

  if (typeof value === 'object') return value;

  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function getCapacity(bundle) {
  const raw =
    bundle.capacity ??
    bundle.gb ??
    bundle.dataCapacity ??
    bundle.label ??
    bundle.title ??
    '';

  const match = String(raw).match(/(\d+(?:\.\d+)?)/);

  if (!match) return null;

  const capacity = Number(match[1]);

  return Number.isFinite(capacity) && capacity > 0
    ? String(capacity)
    : null;
}

function getCheckerType(bundle) {
  const raw = String(
    bundle.checkerType ||
    bundle.type ||
    bundle.title ||
    bundle.label ||
    ''
  ).toUpperCase();

  return ALLOWED_CHECKERS.find(type => raw.includes(type)) || null;
}

function getErrorMessage(body, fallback) {
  return body?.message || body?.error || fallback;
}

// --------------------------------------------------
// DATAMART: NORMAL DATA PURCHASE
// POST /api/purchase
// --------------------------------------------------
async function purchaseData({ phone, network, capacity, reference }) {
  const result = await dataMartRequest('/api/purchase', {
    method: 'POST',
    headers: {
      // Same key for every retry of this logical purchase.
      'X-Idempotency-Key': reference,
    },
    body: JSON.stringify({
      phoneNumber: phone,
      network,
      capacity,
      gateway: 'wallet',
    }),
  });

  if (!result.ok || result.body?.status !== 'success') {
    const error = new Error(
      getErrorMessage(result.body, 'DataMart data purchase failed.')
    );

    error.statusCode = result.statusCode;
    error.providerBody = result.body;
    throw error;
  }

  return result.body;
}

// --------------------------------------------------
// DATAMART: CHECKER STOCK
// GET /api/checkers/products
// --------------------------------------------------
async function checkCheckerStock(checkerType) {
  const result = await dataMartRequest('/api/checkers/products', {
    method: 'GET',
  });

  if (!result.ok || result.body?.status !== 'success') {
    const error = new Error(
      getErrorMessage(result.body, 'Could not check result-checker stock.')
    );

    error.statusCode = result.statusCode;
    throw error;
  }

  const products = Array.isArray(result.body?.data)
    ? result.body.data
    : [];

  const product = products.find(
    item => String(item.name || '').toUpperCase() === checkerType
  );

  if (!product || product.inStock !== true) {
    const error = new Error(
      `${checkerType} result checker is currently out of stock.`
    );

    error.statusCode = 400;
    throw error;
  }

  return product;
}

// --------------------------------------------------
// DATAMART: BUY ONE WAEC / BECE CHECKER
// POST /api/checkers/purchase
// --------------------------------------------------
async function purchaseChecker({ phone, checkerType, reference }) {
  // Always check stock immediately before purchasing.
  await checkCheckerStock(checkerType);

  const result = await dataMartRequest('/api/checkers/purchase', {
    method: 'POST',
    body: JSON.stringify({
      checkerType,
      phoneNumber: phone,
      ref: reference,
      skipSms: false,
    }),
  });

  if (!result.ok || result.body?.status !== 'success') {
    const error = new Error(
      getErrorMessage(result.body, 'Result-checker purchase failed.')
    );

    error.statusCode = result.statusCode;
    error.providerBody = result.body;
    throw error;
  }

  const card = result.body?.data;

  if (!card?.serialNumber || !card?.pin) {
    const error = new Error(
      'DataMart accepted the checker request but did not return the card details.'
    );

    error.uncertain = true;
    error.providerBody = result.body;
    throw error;
  }

  return result.body;
}

// --------------------------------------------------
// INITIALIZE GUEST PAYMENT
// Supported: normal data + WAEC/BECE checkers.
// Wallet top-ups MUST use wallet.js /topup.
// --------------------------------------------------
router.post('/init', async (req, res) => {
  try {
    const {
      amount,
      amountGHS,
      email,
      phone,
      service,
      purpose,
      bundle,
      network,
    } = req.body || {};

    const numAmount = Number(amount ?? amountGHS);

    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid payment amount.',
      });
    }

    const roundedAmount = toPesewas(numAmount) / 100;

    if (roundedAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Payment amount is too small.',
      });
    }

    const normService = String(service || purpose || 'data')
      .trim()
      .toLowerCase();

    if (['wallet', 'topup', 'top-up', 'deposit'].includes(normService)) {
      return res.status(400).json({
        success: false,
        message: 'Use wallet top-up for funding your wallet.',
      });
    }

    const supportedServices = ['data', 'checker', 'waec', 'bece'];

    if (!supportedServices.includes(normService)) {
      return res.status(400).json({
        success: false,
        message: 'This purchase type is not currently supported.',
      });
    }

    const recipientPhone = normalizePhone(phone);

    if (!recipientPhone) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid Ghana recipient phone number.',
      });
    }

    const userId = req.user?.id || null;

    // Guests do not need to provide an email address.
    // Configure PAYSTACK_GUEST_EMAIL with an AMG-controlled email.
    const suppliedEmail = String(email || '').trim().toLowerCase();
    const guestEmail = String(
      process.env.PAYSTACK_GUEST_EMAIL || ''
    ).trim().toLowerCase();

    const userEmail =
      suppliedEmail && isValidEmail(suppliedEmail)
        ? suppliedEmail
        : guestEmail;

    if (!userEmail || !isValidEmail(userEmail)) {
      return res.status(500).json({
        success: false,
        message: 'Guest payment email is not configured. Please contact support.',
      });
    }

    const normNetwork = String(network || '')
      .trim()
      .toUpperCase();

    if (normService === 'data' && !ALLOWED_NETWORKS.includes(normNetwork)) {
      return res.status(400).json({
        success: false,
        message: 'Select a supported data network.',
      });
    }

    const bundleData = getBundleObject(bundle);

    if (normService === 'data' && !getCapacity(bundleData)) {
      return res.status(400).json({
        success: false,
        message: 'Select a valid data bundle.',
      });
    }

    if (
      ['checker', 'waec', 'bece'].includes(normService) &&
      !getCheckerType(bundleData)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Select WAEC or BECE result checker.',
      });
    }

    // Save the network inside bundle JSON because the existing
    // pending_payments schema does not have a network column.
    const savedBundle = {
      ...bundleData,
      network: normNetwork || null,
    };

    const reference = `AMG-${crypto.randomUUID()}`;

    const callbackUrl =
      `${FRONTEND_URL}/verify.html?ref=${encodeURIComponent(reference)}`;

    await query(
      `INSERT INTO pending_payments
        (reference, user_id, email, phone, amount, service, bundle, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')`,
      [
        reference,
        userId,
        userEmail,
        recipientPhone,
        roundedAmount,
        normService,
        JSON.stringify(savedBundle),
      ]
    );

    try {
      const initialized = await paystackInit({
        email: userEmail,
        amountGHS: roundedAmount,
        reference,
        callback_url: callbackUrl,
        metadata: {
          userId,
          phone: recipientPhone,
          service: normService,
          network: normNetwork,
        },
      });

      if (!initialized.authorization_url) {
        throw new Error('Paystack did not return an authorization URL.');
      }

      return res.json({
        success: true,
        authorization_url: initialized.authorization_url,
        reference: initialized.reference || reference,
      });
    } catch (error) {
      await query(
        `UPDATE pending_payments
         SET status = 'init_failed'
         WHERE reference = $1 AND status = 'pending'`,
        [reference]
      );

      console.error('Paystack initialization error:', error.message);

      return res.status(502).json({
        success: false,
        message: 'Could not initialize payment. Please try again.',
      });
    }
  } catch (error) {
    console.error('Paystack init error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not start payment.',
    });
  }
});

// --------------------------------------------------
// SAVE SUCCESSFUL DELIVERY
// A locked pending-payment row prevents duplicate
// transaction records for the same AMG reference.
// --------------------------------------------------
async function saveDeliveredOrder(reference, providerResult, service) {
  return withTransaction(async client => {
    const locked = await client.query(
      `SELECT *
       FROM pending_payments
       WHERE reference = $1
       FOR UPDATE`,
      [reference]
    );

    if (!locked.rows.length) {
      throw new Error('Payment record was not found.');
    }

    const row = locked.rows[0];

    if (row.status === 'delivered') {
      return { alreadyDelivered: true };
    }

    if (row.status !== 'processing') {
      throw new Error(`Unexpected payment state: ${row.status}`);
    }

    const previousBundle = getBundleObject(row.bundle);

    const savedBundle = {
      ...previousBundle,
      provider: providerResult,
    };

    await client.query(
      `UPDATE pending_payments
       SET status = 'delivered',
           bundle = $2
       WHERE reference = $1`,
      [reference, JSON.stringify(savedBundle)]
    );

    // user_id may be NULL for guest purchases.
    await client.query(
      `INSERT INTO transactions
        (id, user_id, type, title, subtitle, reference, amount, status, created_at)
       SELECT $1, $2, $3, $4, $5, $6, $7, 'success', NOW()
       WHERE NOT EXISTS (
         SELECT 1 FROM transactions WHERE reference = $6
       )`,
      [
        crypto.randomUUID(),
        row.user_id,
        service,
        service === 'data' ? 'Data Bundle Purchase' : 'Result Checker Purchase',
        `To ${row.phone}`,
        reference,
        -Number(row.amount),
      ]
    );

    return { delivered: true };
  });
}

// --------------------------------------------------
// VERIFY PAYMENT AND PROCESS DATAMART ORDER
// --------------------------------------------------
async function handleVerify(req, res) {
  const reference =
    req.params.reference ||
    req.body?.reference ||
    req.body?.ref ||
    req.query?.reference ||
    req.query?.ref;

  if (!reference || typeof reference !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Payment reference is required.',
    });
  }

  try {
    const pendingResult = await query(
      `SELECT *
       FROM pending_payments
       WHERE reference = $1
       LIMIT 1`,
      [reference]
    );

    if (!pendingResult.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Payment reference was not found.',
      });
    }

    let pending = pendingResult.rows[0];

    if (pending.status === 'delivered' || pending.status === 'done') {
      return res.json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        alreadyVerified: true,
        message: 'Your purchase has already been processed.',
        reference,
      });
    }

    if (pending.status === 'processing') {
      return res.json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'processing',
        message: 'Payment confirmed. Your order is being processed.',
        reference,
      });
    }

    if (pending.status === 'delivery_failed') {
      return res.status(200).json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'failed',
        message: 'Payment was received, but delivery needs support attention.',
        reference,
      });
    }

    if (pending.status === 'init_failed') {
      return res.status(400).json({
        success: false,
        message: 'This payment session could not be initialized.',
      });
    }

    if (!['pending', 'delivery_unknown'].includes(pending.status)) {
      return res.status(400).json({
        success: false,
        message: 'This payment is not available for verification.',
      });
    }

    // Never trust the browser's claim that payment succeeded.
    const verified = await paystackVerify(reference);

    if (!verified.paid) {
      return res.status(400).json({
        success: false,
        paymentStatus: 'unpaid',
        message: `Payment is not successful. Paystack status: ${verified.paystackStatus}`,
      });
    }

    if (verified.reference !== reference) {
      return res.status(400).json({
        success: false,
        message: 'Payment reference does not match.',
      });
    }

    if (String(verified.currency || '').toUpperCase() !== 'GHS') {
      console.error('Paystack currency mismatch:', {
        reference,
        currency: verified.currency,
      });

      return res.status(400).json({
        success: false,
        message: 'Payment currency must be GHS.',
      });
    }

    const expectedPesewas = toPesewas(pending.amount);
    const paidPesewas = toPesewas(verified.amountGHS);

    if (
      !Number.isFinite(expectedPesewas) ||
      expectedPesewas <= 0 ||
      paidPesewas !== expectedPesewas
    ) {
      console.error('Paystack amount mismatch:', {
        reference,
        expectedPesewas,
        paidPesewas,
      });

      return res.status(400).json({
        success: false,
        message: 'Verified amount does not match the requested amount.',
      });
    }

    const paidAmount = paidPesewas / 100;
    const service = String(pending.service || '').toLowerCase();

    // Preserve legacy wallet handling, but new wallet funding must
    // continue to use wallet.js /topup.
    if (service === 'wallet') {
      const walletResult = await withTransaction(async client => {
        const locked = await client.query(
          `SELECT * FROM pending_payments
           WHERE reference = $1
           FOR UPDATE`,
          [reference]
        );

        if (!locked.rows.length) throw new Error('Payment not found.');

        const row = locked.rows[0];

        if (row.status === 'done') return { alreadyDone: true };

        if (row.status !== 'pending') {
          throw new Error('Wallet payment is not pending.');
        }

        if (!row.user_id) throw new Error('Wallet payment has no user.');

        const updated = await client.query(
          `UPDATE users
           SET balance = COALESCE(balance, 0) + $1,
               total_deposits = COALESCE(total_deposits, 0) + $1
           WHERE id = $2
           RETURNING balance`,
          [paidAmount, row.user_id]
        );

        if (!updated.rows.length) throw new Error('Wallet user not found.');

        await client.query(
          `INSERT INTO transactions
            (id, user_id, type, amount, status, reference, created_at)
           VALUES ($1, $2, 'deposit', $3, 'success', $4, NOW())`,
          [crypto.randomUUID(), row.user_id, paidAmount, reference]
        );

        await client.query(
          `UPDATE pending_payments SET status = 'done'
           WHERE reference = $1`,
          [reference]
        );

        return { balance: Number(updated.rows[0].balance) };
      });

      return res.json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'not_applicable',
        message: 'Wallet funded successfully.',
        reference,
        amount: paidAmount,
        balance: walletResult.balance,
      });
    }

    const bundle = getBundleObject(pending.bundle);
    const phone = normalizePhone(pending.phone);

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'The saved recipient phone number is invalid.',
      });
    }

    // Claim the order before contacting DataMart.
    // Concurrent verification requests cannot both submit it.
    const claim = await withTransaction(async client => {
      const locked = await client.query(
        `SELECT *
         FROM pending_payments
         WHERE reference = $1
         FOR UPDATE`,
        [reference]
      );

      if (!locked.rows.length) throw new Error('Payment not found.');

      const row = locked.rows[0];

      if (row.status === 'delivered') {
        return { alreadyDelivered: true };
      }

      if (row.status === 'processing') {
        return { processing: true };
      }

      if (row.status === 'delivery_failed') {
        return { failed: true };
      }

      if (!['pending', 'delivery_unknown'].includes(row.status)) {
        throw new Error(`Cannot process payment in state ${row.status}.`);
      }

      await client.query(
        `UPDATE pending_payments
         SET status = 'processing'
         WHERE reference = $1`,
        [reference]
      );

      return { claimed: true, previousStatus: row.status };
    });

    if (claim.alreadyDelivered) {
      return res.json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        alreadyVerified: true,
        reference,
      });
    }

    if (claim.processing) {
      return res.json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'processing',
        message: 'Your order is already being processed.',
        reference,
      });
    }

    if (claim.failed) {
      return res.json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'failed',
        message: 'Your order needs support attention.',
        reference,
      });
    }

    let providerResult;

    try {
      if (service === 'data') {
        const network = String(bundle.network || '').toUpperCase();
        const capacity = getCapacity(bundle);

        if (!ALLOWED_NETWORKS.includes(network) || !capacity) {
          throw new Error('Saved data bundle details are invalid.');
        }

        providerResult = await purchaseData({
          phone,
          network,
          capacity,
          reference,
        });
      } else if (
        ['checker', 'waec', 'bece'].includes(service)
      ) {
        const checkerType = getCheckerType(bundle);

        if (!checkerType) {
          throw new Error('Saved result-checker type is invalid.');
        }

        providerResult = await purchaseChecker({
          phone,
          checkerType,
          reference,
        });
      } else {
        throw new Error('Unsupported purchase service.');
      }
    } catch (providerError) {
      console.error('DataMart purchase error:', {
        reference,
        message: providerError.message,
        statusCode: providerError.statusCode,
      });

      const isDataPurchase = service === 'data';

      // Data purchase is safe to retry with the SAME idempotency key.
      // Checker purchases have no documented idempotency header.
      const uncertain =
        providerError.uncertain ||
        !providerError.statusCode ||
        providerError.statusCode >= 500 ||
        providerError.statusCode === 409;

      const nextStatus =
        uncertain ? 'delivery_unknown' : 'delivery_failed';

      await query(
        `UPDATE pending_payments
         SET status = $2,
             bundle = $3
         WHERE reference = $1 AND status = 'processing'`,
        [
          reference,
          nextStatus,
          JSON.stringify({
            ...bundle,
            providerError: providerError.message,
            providerStatus: providerError.statusCode || null,
          }),
        ]
      );

      return res.status(200).json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: nextStatus,
        retrySafe: isDataPurchase && uncertain,
        message: uncertain
          ? 'Payment is confirmed, but delivery status is not yet certain. Please check again or contact support.'
          : providerError.message,
        reference,
      });
    }

    const saved = await saveDeliveredOrder(
      reference,
      providerResult,
      service
    );

    const providerData = providerResult?.data || {};

    return res.json({
      success: true,
      paymentStatus: 'paid',
      deliveryStatus: 'delivered',
      alreadyVerified: Boolean(saved.alreadyDelivered),
      message: 'Payment confirmed and your order was accepted successfully.',
      reference,
      amount: paidAmount,
      service,
      order: {
        orderReference:
          providerData.orderReference ||
          providerData.reference ||
          providerData.transactionReference ||
          reference,
        orderStatus: providerData.orderStatus || 'completed',
        network: providerData.network || bundle.network || null,
        capacity: providerData.capacity || null,
        checkerType: providerData.checkerType || null,
        serialNumber: providerData.serialNumber || null,
        pin: providerData.pin || null,
      },
    });
  } catch (error) {
    console.error('Paystack verify error:', error);

    if (error.status) {
      return res.status(error.status).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Could not verify or process this payment. Please contact support if you were charged.',
    });
  }
}

router.get('/verify/:reference', handleVerify);
router.get('/verify', handleVerify);
router.post('/verify', handleVerify);

export default router;
