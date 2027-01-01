import express from 'express';
import crypto from 'node:crypto';
import { query, withTransaction } from '../lib/db.js';
import { paystackInit, paystackVerify } from '../lib/paystack.js';
import { quotePaystackFee, matchesPaystackQuote } from '../lib/payment-fees.js';
import {
  getQuickPurchaseTransactionStatus,
  shouldRepairCreditedWalletTopup,
} from '../lib/financial-safety.js';
import {
  recordBusinessPurchaseLedger,
  recordPendingProviderCost,
  recordPaystackPaymentFee,
} from '../lib/business-ledger.js';
import { extractActualProviderCost } from '../lib/provider-cost.js';
import { authRequired, verifyToken } from '../lib/auth.js';
import { sendPushToAdmins, sendPushToUser } from '../lib/push.js';
import { sendDeliveryConfirmation } from '../lib/email.js';
import { isMtnVerificationEnabled, verifyMtnDataOrder } from '../lib/datamart-verification.js';
import { getDataMartOrderReference } from '../lib/datamart-order-reference.js';
import {
  extractDataMartOrderStatus as extractSharedDataMartOrderStatus,
  isDataMartOrderComplete,
  isDataMartOrderFailed,
  dataMartOrderStatusPath,
} from '../lib/datamart-order-status.js';
import { keepNewestPaystackRefundStatus, makePaystackRefundReference, normalizePaystackRefundStatus, requestPaystackRefund } from '../lib/paystack-refunds.js';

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

const DATAMART_ORDER_STATUSES = [
  'pending', 'waiting', 'processing', 'completed',
  'failed', 'refunded', 'cancelled',
];

// --------------------------------------------------
// GENERAL HELPERS
// --------------------------------------------------

function customerSafeErrorMessage(error, fallback) {
  const message = String(error?.message || '').trim();
  if (/data[\s-]?mart|supplier|provider/i.test(message)) return fallback;
  return message || fallback;
}

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round((number + Number.EPSILON) * 100) / 100;
}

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

function getBundleObject(value) {
  if (!value) return {};

  if (typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function getStoredObject(value) {
  if (!value) return {};

  if (typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function getCapacity(bundle) {
  const raw =
    bundle.capacity ??
    bundle.gb ??
    bundle.dataCapacity ??
    bundle.bundleCapacity ??
    bundle.label ??
    bundle.title ??
    bundle.bundleName ??
    '';

  const match = String(raw).match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;

  const capacity = Number(match[1]);
  return Number.isFinite(capacity) && capacity > 0 ? capacity : null;
}

function getCheckerType(bundle) {
  const raw = String(
    bundle.checkerType ||
    bundle.type ||
    bundle.title ||
    bundle.label ||
    bundle.bundleName ||
    ''
  ).toUpperCase();

  return ALLOWED_CHECKERS.find(type => raw.includes(type)) || null;
}

function getErrorMessage(body, fallback) {
  return body?.message || body?.error || fallback;
}

function getProviderData(providerResult) {
  return providerResult?.data &&
    typeof providerResult.data === 'object'
    ? providerResult.data
    : {};
}

// Extract only known provider reference fields.
// Do not accidentally use an unrelated customer or payment reference.
function getProviderOrderReference(providerResult, amgReference = null, fallbackReference = null) {
  return getDataMartOrderReference(providerResult, amgReference, fallbackReference);
}

function getSavedOrderReference(row, bundle) {
  const provider = getStoredObject(bundle?.provider);
  const savedResponse = getStoredObject(row?.provider_response);
  const amgReference = row?.reference || null;
  const network = String(bundle?.network || row?.network || '').toUpperCase();
  const isMtn = network === 'YELLO' || network === 'MTN';

  // A provider reference equal to our internal AMG reference is not a
  // DataMart-generated order reference. Never accept it for MTN/Yello.
  const storedColumn = String(row?.provider_reference || '').trim();
  if (storedColumn && (!isMtn || storedColumn !== String(amgReference || '').trim())) {
    return storedColumn;
  }

  return (
    getProviderOrderReference(provider, amgReference) ||
    getProviderOrderReference(savedResponse, amgReference) ||
    null
  );
}

function getNetworkLabel(network) {
  const value = String(network || '').toUpperCase();

  if (value === 'YELLO') return 'Yello';
  if (value === 'TELECEL') return 'Telecel';
  if (value === 'AT_PREMIUM') return 'AT';

  return value || 'Data';
}

function getProductName(row, bundle) {
  const savedName = String(bundle.bundleName || '').trim();

  if (
    savedName &&
    !/^data bundle$/i.test(savedName) &&
    !/^data$/i.test(savedName)
  ) {
    return savedName;
  }

  if (String(row.service || '').toLowerCase() === 'checker') {
    return `${bundle.checkerType || 'Result'} Checker`;
  }

  const capacity = bundle.capacity ?? getCapacity(bundle);
  const capacityText = capacity ? `${capacity}GB` : '';

  return [
    getNetworkLabel(bundle.network || row.network),
    capacityText,
  ].filter(Boolean).join(' ') || 'Data Bundle';
}

function paymentResponse(reference, paymentStatus, deliveryStatus, message) {
  return {
    success: true,
    reference,
    paymentStatus,
    deliveryStatus,
    message,
  };
}

// The receipt date is the original purchase initiation time.
// It is deliberately NOT verified_at or delivered_at.
function receiptDetails(row, deliveryStatus, providerData = {}) {
  const bundle = getBundleObject(row.bundle);

  const purchaseDateTime = row.created_at
    ? new Date(row.created_at).toISOString()
    : null;

  const network = String(bundle.network || row.network || '').toUpperCase();
  const isMtn = network === 'YELLO' || network === 'MTN';
  // Show the customer's AMG reference on receipts. Supplier order references
  // remain internal and are used only for backend delivery reconciliation.
  const purchaseReference = String(row.reference || '');

  return {
    receipt: {
      purchaseReference,
      mtnActivationNotice: bundle.mtnVerification?.notice || null,
      reference: purchaseReference,
      service: String(row.service || '').toLowerCase(),
      product: getProductName(row, bundle),
      phone: row.phone || null,
      email: row.email || null,
      network: bundle.network || row.network || null,
      capacity: bundle.capacity || getCapacity(bundle) || null,
      checkerType: bundle.checkerType || null,
      amount: Number(row.amount || 0),
      currency: 'GHS',
      paymentStatus: 'paid',
      deliveryStatus,
      refundStatus: row.paystack_refund_status || 'not_requested',
      refundReference: row.paystack_refund_reference || null,
      refundAmount: row.paystack_refund_amount === null || row.paystack_refund_amount === undefined ? null : Number(row.paystack_refund_amount),
      refundMessage: ['failed', 'refunded', 'cancelled'].includes(String(deliveryStatus || '').toLowerCase()) ? getPaystackRefundMessage(row.paystack_refund_status) : null,
      purchaseDateTime,
      date: purchaseDateTime,
      serialNumber: providerData.serialNumber || null,
      pin: providerData.pin || null,
    },
  };
}

function getPaystackRefundMessage(status) {
  switch (String(status || '').toLowerCase()) {
    case 'requesting':
      return 'AMG is submitting your refund request securely. You do not need to make another payment.';
    case 'pending':
    case 'processing':
      return 'Your refund request has been submitted and is being processed. Please allow time for your payment method to reflect the reversal.';
    case 'processed':
      return 'Your refund has been processed. Depending on your bank or payment method, it may take up to 10 business days to appear.';
    case 'needs-attention':
      return 'Your refund needs additional information before it can continue. Please contact AMG Support for assistance.';
    case 'failed':
    case 'needs_review':
      return 'We could not complete the refund automatically. Please contact AMG Support with your purchase reference.';
    default:
      return 'Your delivery could not be completed. Your refund is awaiting review. Please contact AMG Support if you need assistance.';
  }
}

async function savePaystackRefundState(reference, refund, errorMessage = null) {
  return withTransaction(async client => {
    const locked = await client.query(
      `SELECT paystack_refund_status FROM pending_payments WHERE reference = $1 FOR UPDATE`,
      [reference]
    );
    if (!locked.rows.length) return null;
    const currentStatus = String(locked.rows[0].paystack_refund_status || 'not_requested');
    // Keep lifecycle updates monotonic if a webhook arrives before the API response.
    const requestedStatus = String(refund?.status || (errorMessage ? 'needs_review' : 'pending'));
    const incomingStatus = keepNewestPaystackRefundStatus(currentStatus, requestedStatus);
    const refundReference = refund?.reference || makePaystackRefundReference(reference);
    const amountGHS = Number.isSafeInteger(refund?.amountPesewas)
      ? refund.amountPesewas / 100
      : null;
    const updated = await client.query(
      `UPDATE pending_payments
       SET paystack_refund_reference = COALESCE(paystack_refund_reference, $2),
           paystack_refund_status = $3,
           paystack_refund_amount = COALESCE($4, paystack_refund_amount),
           paystack_refund_response = COALESCE($5::jsonb, paystack_refund_response),
           paystack_refund_error = $6,
           paystack_refund_updated_at = NOW(),
           paystack_refunded_at = CASE WHEN $3 = 'processed' THEN COALESCE(paystack_refunded_at, NOW()) ELSE paystack_refunded_at END,
           updated_at = NOW()
       WHERE reference = $1 RETURNING *`,
      [
        reference, refundReference, incomingStatus, amountGHS,
        refund?.response ? JSON.stringify(refund.response) : null, errorMessage,
      ]
    );
    return updated.rows[0] || null;
  });
}

async function claimQuickPurchaseRefund(reference) {
  return withTransaction(async client => {
    const result = await client.query(
      `SELECT * FROM pending_payments WHERE reference = $1 FOR UPDATE`,
      [reference]
    );
    if (!result.rows.length) return { claimed: false, row: null };

    const row = result.rows[0];
    const status = String(row.paystack_refund_status || 'not_requested');
    const updatedAt = row.paystack_refund_updated_at
      ? new Date(row.paystack_refund_updated_at).getTime()
      : 0;
    const ageMs = Date.now() - updatedAt;

    // A processed refund is final. For every other state, re-check Paystack
    // using the same unique refund reference; the helper never posts a second
    // refund when Paystack already has a record.
    if (status === 'processed') {
      return { claimed: false, row };
    }

    // A crashed request can be recovered by the same unique Paystack reference.
    // A recent claim is left alone so parallel verify requests cannot race.
    if (status === 'requesting' && ageMs < 120000) {
      return { claimed: false, row };
    }
    if (status === 'needs_review' && ageMs < 60000) {
      return { claimed: false, row };
    }

    const refundReference = makePaystackRefundReference(reference);
    const updated = await client.query(
      `UPDATE pending_payments
       SET paystack_refund_reference = COALESCE(paystack_refund_reference, $2),
           paystack_refund_status = 'requesting',
           paystack_refund_error = NULL,
           paystack_refund_updated_at = NOW(),
           updated_at = NOW()
       WHERE reference = $1
       RETURNING *`,
      [reference, refundReference]
    );
    return { claimed: true, row: updated.rows[0] || row };
  });
}

async function ensureQuickPurchaseRefund(paymentRow) {
  if (
    !paymentRow ||
    paymentRow.payment_status !== 'paid' ||
    !['data', 'checker'].includes(String(paymentRow.service || '').toLowerCase()) ||
    !['failed', 'refunded', 'cancelled'].includes(String(paymentRow.delivery_status || '').toLowerCase())
  ) return paymentRow;

  const reference = String(paymentRow.reference || '');
  const claim = await claimQuickPurchaseRefund(reference);
  if (!claim.claimed) return claim.row || paymentRow;

  const grossAmount = Number(paymentRow.payment_total ?? paymentRow.amount);
  const amountPesewas = toPesewas(grossAmount);

  try {
    const refund = await requestPaystackRefund({ paymentReference: reference, amountPesewas });
    const saved = await savePaystackRefundState(reference, refund);
    return saved || paymentRow;
  } catch (error) {
    console.error('AMG automatic Paystack refund requires attention:', {
      reference, statusCode: error.statusCode || null, message: error.message,
    });
    const saved = await savePaystackRefundState(reference, null, error.message).catch(saveError => {
      console.error('Could not save Paystack refund state:', { reference, message: saveError.message });
      return null;
    });
    return saved || paymentRow;
  }
}
function mapDataMartStatus(orderStatus) {
  const status = String(orderStatus || '').trim().toLowerCase();

  if (isDataMartOrderComplete(status)) {
    return { status: 'delivered', deliveryStatus: 'delivered' };
  }

  if (status === 'refunded') {
    return { status: 'refunded', deliveryStatus: 'refunded' };
  }

  if (['cancelled', 'canceled'].includes(status)) {
    return { status: 'cancelled', deliveryStatus: 'cancelled' };
  }

  if (isDataMartOrderFailed(status)) {
    return { status: 'delivery_failed', deliveryStatus: 'failed' };
  }

  return { status: 'processing', deliveryStatus: 'processing' };
}

// --------------------------------------------------
// DATAMART REQUEST
// --------------------------------------------------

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

// --------------------------------------------------
// DATAMART ORDER STATUS
// --------------------------------------------------

function extractDataMartOrderStatus(body) {
  return extractSharedDataMartOrderStatus(body);
}

async function checkDataMartOrderStatus(orderReference, amgReference) {
  if (!orderReference) {
    throw new Error('The DataMart order reference is missing.');
  }

  console.info('AMG DataMart status check started:', {
    amgReference,
    providerReference: orderReference,
  });

  const result = await dataMartRequest(
    dataMartOrderStatusPath(orderReference),
    { method: 'GET' }
  );

  const orderStatus = extractDataMartOrderStatus(result.body);

  console.info('AMG DataMart status check response:', {
    amgReference,
    providerReference: orderReference,
    httpStatus: result.statusCode,
    providerStatus: result.body?.status || null,
    orderStatus: orderStatus || 'not-recognised',
    responseKeys: Object.keys(result.body || {}),
    dataKeys: Object.keys(
      result.body?.data &&
      typeof result.body.data === 'object'
        ? result.body.data
        : {}
    ),
  });

  if (!result.ok || !(result.body?.status === 'success' || result.body?.success === true)) {
    const error = new Error(
      getErrorMessage(
        result.body,
        'Could not retrieve DataMart order status.'
      )
    );

    error.statusCode = result.statusCode;
    throw error;
  }

  if (!orderStatus) {
    const error = new Error(
      'DataMart response did not contain a recognised order status.'
    );

    error.statusCode = 502;
    error.providerBody = result.body;
    throw error;
  }

  const data = getStoredObject(result.body.data);

  return {
    ...result.body,
    data: {
      ...data,
      orderStatus,
    },
  };
}

// --------------------------------------------------
// REFRESH AN EXISTING DATAMART DATA ORDER
// --------------------------------------------------

// This function ONLY checks an existing provider order.
// It never submits another purchase.
//
// MTN/Yello status lookups MUST use DataMart's generated order reference.
// Telecel and AT may use the AMG ref as confirmed by DataMart support.

async function refreshExistingDataOrder(reference) {
  const existing = await query(
    `SELECT *
     FROM pending_payments
     WHERE reference = $1
     LIMIT 1`,
    [reference]
  );

  if (!existing.rows.length) {
    throw new Error('Payment record was not found.');
  }

  const initialRow = existing.rows[0];

  if (initialRow.payment_status !== 'paid') {
    return {
      row: initialRow,
      deliveryStatus: initialRow.delivery_status || 'pending',
    };
  }

  if (String(initialRow.service || '').toLowerCase() !== 'data') {
    return {
      row: initialRow,
      deliveryStatus: initialRow.delivery_status || 'processing',
    };
  }

  const initialBundle = getBundleObject(initialRow.bundle);

  const savedProviderReference = getSavedOrderReference(
    initialRow,
    initialBundle
  );

  const network = String(initialBundle.network || initialRow.network || '').toUpperCase();
  const isMtn = network === 'YELLO' || network === 'MTN';

  if (isMtn && !savedProviderReference) {
    const error = new Error(
      'DataMart order reference is missing. The MTN/Yello order cannot be checked using the AMG reference.'
    );
    error.statusCode = 409;
    throw error;
  }

  const orderReference = savedProviderReference || reference;

  console.info('AMG existing order reconciliation:', {
    reference,
    hasSavedProviderReference: Boolean(savedProviderReference),
    usingAMGReferenceFallback: !savedProviderReference,
    providerReference: orderReference,
    paymentStatus: initialRow.payment_status,
    savedDeliveryStatus: initialRow.delivery_status,
    savedOrderStatus: initialRow.status,
  });

  let providerStatus;

  try {
    providerStatus = await checkDataMartOrderStatus(
      orderReference,
      reference
    );
  } catch (firstError) {
    // If a saved provider reference was used and it failed, do not
    // silently try a different reference. Preserve the actual error.
    console.error('AMG DataMart reconciliation lookup failed:', {
      reference,
      providerReference: orderReference,
      message: firstError.message,
      statusCode: firstError.statusCode || null,
    });

    throw firstError;
  }

  const providerData = getStoredObject(providerStatus.data);
  const mapped = mapDataMartStatus(providerData.orderStatus);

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

    if (row.payment_status !== 'paid') {
      return {
        row,
        deliveryStatus: row.delivery_status || 'pending',
      };
    }

    if (String(row.service || '').toLowerCase() !== 'data') {
      return {
        row,
        deliveryStatus: row.delivery_status || 'processing',
      };
    }

    if (row.status === 'delivered' || row.status === 'done') {
      await recordPaidPurchase(client, row);

      return {
        row,
        deliveryStatus: 'delivered',
        providerData,
        orderStatus: 'completed',
      };
    }

    const currentBundle = getBundleObject(row.bundle);
    const originalProvider = getStoredObject(currentBundle.provider);

    const currentProviderReference = getSavedOrderReference(
      row,
      currentBundle
    );

    // Prevent a status response for one order being applied to another.
    if (
      currentProviderReference &&
      savedProviderReference &&
      String(currentProviderReference) !== String(savedProviderReference)
    ) {
      console.error('AMG DataMart reference changed during reconciliation:', {
        reference,
      });

      return {
        row,
        deliveryStatus: row.delivery_status || 'processing',
      };
    }

    const updatedBundle = {
      ...currentBundle,
      provider: {
        ...originalProvider,
        statusCheck: providerStatus,
        data: {
          ...getStoredObject(originalProvider.data),
          ...providerData,
          orderStatus: providerData.orderStatus,
        },
      },
    };

    const update = await client.query(
      `UPDATE pending_payments
       SET status = $2,
           payment_status = 'paid',
           delivery_status = $3,
           bundle = $4,
           provider_reference = CASE
             WHEN provider_reference = reference THEN $5
             ELSE COALESCE(provider_reference, $5)
           END,
           delivered_at = CASE
             WHEN $3 = 'delivered'
               THEN COALESCE(delivered_at, NOW())
             ELSE delivered_at
           END,
           updated_at = NOW()
       WHERE reference = $1
       RETURNING *`,
      [
        reference,
        mapped.status,
        mapped.deliveryStatus,
        JSON.stringify(updatedBundle),
        savedProviderReference || orderReference,
      ]
    );

    const updatedRow = update.rows[0];

    await recordPaidPurchase(client, updatedRow);

    console.info('AMG DataMart order reconciled:', {
      reference,
      providerReference: orderReference,
      providerOrderStatus: providerData.orderStatus,
      amgDeliveryStatus: mapped.deliveryStatus,
    });

    return {
      row: updatedRow,
      deliveryStatus: mapped.deliveryStatus,
      providerData,
      orderStatus: providerData.orderStatus,
    };
  });
}

// --------------------------------------------------

/* --------------------------------------------------
   QUICK PURCHASE ORDER TRACKING
-------------------------------------------------- */
const TRACK_TERMINAL_STATUSES = new Set([
  'delivered', 'done', 'success', 'successful', 'completed',
  'failed', 'delivery_failed', 'refunded', 'cancelled',
]);

function maskTrackingPhone(value) {
  const phone = normalizePhone(value);
  return phone ? '••••••' + phone.slice(-4) : null;
}

function quickPurchaseTrackingItem(row, refreshWarning = false) {
  const bundle = getBundleObject(row.bundle);
  const service = String(row.service || '').toLowerCase();
  let deliveryStatus = String(row.delivery_status || row.status || 'processing').toLowerCase();

  if (['delivered', 'done', 'completed', 'success', 'successful'].includes(String(row.status || '').toLowerCase())) {
    deliveryStatus = 'delivered';
  } else if (
    ['delivery_failed', 'failed'].includes(String(row.status || '').toLowerCase()) &&
    !['refunded', 'cancelled'].includes(deliveryStatus)
  ) {
    deliveryStatus = 'failed';
  }

  return {
    reference: String(row.reference || ''),
    service,
    serviceLabel: service === 'checker' ? 'Result Checker' : 'Data Bundle',
    product: getProductName(row, bundle),
    network: service === 'checker'
      ? String(bundle.checkerType || 'WAEC / BECE')
      : getNetworkLabel(bundle.network || row.network),
    recipient: maskTrackingPhone(row.phone),
    amount: Number(row.amount || 0),
    currency: 'GHS',
    paymentStatus: String(row.payment_status || 'paid').toLowerCase(),
    deliveryStatus,
    purchaseDate: row.created_at ? new Date(row.created_at).toISOString() : null,
    deliveredAt: row.delivered_at ? new Date(row.delivered_at).toISOString() : null,
    lastUpdatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    refundStatus: String(row.paystack_refund_status || 'not_requested').toLowerCase(),
    statusRefreshNote: refreshWarning
      ? 'Live status could not be refreshed. Showing the last status recorded by AMG.'
      : null,
  };
}

async function refreshTrackingRows(rows, maxRefresh = 3) {
  const refreshable = rows
    .filter(row =>
      String(row.service || '').toLowerCase() === 'data' &&
      !TRACK_TERMINAL_STATUSES.has(String(row.delivery_status || '').toLowerCase()) &&
      !TRACK_TERMINAL_STATUSES.has(String(row.status || '').toLowerCase())
    )
    .slice(0, maxRefresh);

  const refreshed = new Map();
  await Promise.all(refreshable.map(async row => {
    try {
      const result = await refreshExistingDataOrder(row.reference);
      if (result?.row) refreshed.set(row.reference, result.row);
    } catch (error) {
      console.warn('AMG Quick Purchase tracking refresh failed:', {
        reference: row.reference,
        statusCode: error.statusCode || null,
        message: error.message,
      });
      refreshed.set(row.reference, { ...row, _trackingRefreshFailed: true });
    }
  }));

  return rows.map(row => {
    const current = refreshed.get(row.reference) || row;
    return quickPurchaseTrackingItem(current, Boolean(current._trackingRefreshFailed));
  });
}

async function findQuickPurchaseByReference(reference) {
  const result = await query(
    `SELECT reference, user_id, phone, amount, service, bundle, network,
            status, payment_status, delivery_status, created_at, updated_at,
            delivered_at, paystack_refund_status
     FROM pending_payments
     WHERE reference = $1
       AND service IN ('data', 'checker')
       AND payment_status = 'paid'
     LIMIT 1`,
    [reference]
  );
  return result.rows[0] || null;
}

// PUBLIC DATAMART CATALOGUE PROXY
// --------------------------------------------------

router.get('/data-packages', async (req, res) => {
  try {
    const network = String(req.query.network || '')
      .trim()
      .toUpperCase();

    if (network && !ALLOWED_NETWORKS.includes(network)) {
      return res.status(400).json({
        status: 'error',
        success: false,
        message: 'Select a supported network.',
      });
    }

    const path = network
      ? `/api/developer/data-packages?network=${encodeURIComponent(network)}`
      : '/api/developer/data-packages';

    const result = await dataMartRequest(path, { method: 'GET' });

    if (!result.ok || !(result.body?.status === 'success' || result.body?.success === true)) {
      console.error('DataMart data catalogue error:', result.body);

      return res.status(502).json({
        status: 'error',
        success: false,
        message: 'Could not retrieve available data packages.',
      });
    }

    const rawData = result.body.data;

    const safePackage = item => ({
      capacity: item.capacity,
      mb: item.mb,
      network: item.network,
    });

    let safeData;
    let selectedPackages = null;

    if (Array.isArray(rawData)) {
      selectedPackages = rawData;
      safeData = rawData.map(safePackage);
    } else if (rawData && typeof rawData === 'object') {
      safeData = {};
      for (const [networkName, packages] of Object.entries(rawData)) {
        if (Array.isArray(packages)) {
          safeData[networkName] = packages.map(safePackage);
        }
      }
      const aliases = network === 'YELLO' ? ['YELLO', 'MTN'] :
        network === 'AT_PREMIUM' ? ['AT_PREMIUM', 'AT', 'AIRTELTIGO', 'ATIGO'] :
        network ? [network] : [];
      const match = Object.entries(rawData).find(([name, value]) =>
        Array.isArray(value) && aliases.includes(String(name).toUpperCase())
      );
      if (network) {
        selectedPackages = match?.[1] ||
          (Array.isArray(rawData.packages) ? rawData.packages :
            Array.isArray(rawData.data) ? rawData.data : null);
      }
    } else {
      safeData = {};
    }

    // A successful, network-specific catalogue response is the live stock
    // source of truth. Mark absent configured capacities unavailable, and
    // allow them to become available again when they reappear upstream.
    if (network && Array.isArray(selectedPackages)) {
      const liveCapacities = [...new Set(
        selectedPackages.map(item => getCapacity(item)).filter(Number.isFinite)
      )];
      await query(
        `UPDATE service_prices
         SET provider_available = (capacity = ANY($2::numeric[])),
             provider_checked_at = NOW()
         WHERE LOWER(service) = 'data'
           AND UPPER(network) = $1
           AND is_active = true`,
        [network, liveCapacities]
      );
    }

    return res.json({
      status: 'success',
      success: true,
      pricingTier: result.body.pricingTier || '',
      availabilityCheckedAt: network && Array.isArray(selectedPackages) ? new Date().toISOString() : null,
      data: safeData,
    });
  } catch (error) {
    console.error('DataMart data catalogue request failed:', error.message);

    return res.status(500).json({
      status: 'error',
      success: false,
      message: 'Unable to load data packages. Please try again.',
    });
  }
});

// --------------------------------------------------
// DATAMART CHECKER CATALOGUE
// --------------------------------------------------

router.get('/checkers/products', async (req, res) => {
  try {
    const result = await dataMartRequest(
      '/api/checkers/products',
      { method: 'GET' }
    );

    if (!result.ok || !(result.body?.status === 'success' || result.body?.success === true)) {
      return res.status(502).json({
        status: 'error',
        success: false,
        message: 'Could not retrieve result-checker availability.',
      });
    }

    const rawProducts = result.body?.data;

    const products = Array.isArray(rawProducts)
      ? rawProducts
      : Array.isArray(rawProducts?.products)
        ? rawProducts.products
        : [];

    // Sync checker stock only after the supplier confirms a valid catalogue
    // response; a supplier timeout must never mark products out of stock.
    for (const checkerType of ALLOWED_CHECKERS) {
      const supplierProduct = products.find(item => {
        const name = String(
          item.checkerType || item.type || item.name || item.product || ''
        ).toUpperCase();
        return name === checkerType || name.includes(checkerType);
      });
      await query(
        `UPDATE service_prices
         SET provider_available = $2, provider_checked_at = NOW()
         WHERE LOWER(service) = 'checker'
           AND UPPER(checker_type) = $1
           AND is_active = true`,
        [checkerType, supplierProduct?.inStock === true]
      );
    }

    return res.json({
      status: 'success',
      success: true,
      availabilityCheckedAt: new Date().toISOString(),
      data: products.map(item => ({
        id: item.id,
        name: item.name || item.checkerType || item.type,
        description: item.description || '',
        inStock: item.inStock === true,
        stockCount: Number(item.stockCount || 0),
      })),
    });
  } catch (error) {
    console.error('DataMart checker catalogue request failed:', error.message);

    return res.status(500).json({
      status: 'error',
      success: false,
      message: 'Unable to load result checkers. Please try again.',
    });
  }
});

// --------------------------------------------------
// AMG QUICK-PURCHASE PRICING
// --------------------------------------------------

function validateAMGPrice(product) {
  if (!product.is_active) {
    const error = new Error('This product is currently unavailable.');
    error.statusCode = 400;
    throw error;
  }

  if (!product.provider_available) {
    const error = new Error(
      'This product is currently unavailable from the provider.'
    );
    error.statusCode = 400;
    throw error;
  }

  const sellingPrice = money(product.quick_price);
  const providerPrice = money(product.provider_price);

  if (
    sellingPrice === null ||
    providerPrice === null ||
    sellingPrice <= 0 ||
    providerPrice < 0
  ) {
    const error = new Error(
      'AMG pricing is incomplete for this product.'
    );
    error.statusCode = 503;
    throw error;
  }

  if (sellingPrice < providerPrice) {
    const error = new Error(
      'This product is temporarily unavailable while its price is reviewed.'
    );
    error.statusCode = 503;
    throw error;
  }

  return {
    ...product,
    sellingPrice,
    providerPrice,
    profit: money(sellingPrice - providerPrice),
  };
}

async function getAMGDataPrice(network, capacity) {
  const result = await query(
    `SELECT *
     FROM service_prices
     WHERE LOWER(service) = 'data'
       AND UPPER(network) = $1
       AND capacity = $2
     LIMIT 1`,
    [network, capacity]
  );

  if (!result.rows.length) {
    const error = new Error(
      'This data bundle has not been configured in AMG pricing.'
    );
    error.statusCode = 400;
    throw error;
  }

  return validateAMGPrice(result.rows[0]);
}

async function getAMGCheckerPrice(checkerType) {
  const result = await query(
    `SELECT *
     FROM service_prices
     WHERE LOWER(service) = 'checker'
       AND UPPER(checker_type) = $1
     LIMIT 1`,
    [checkerType]
  );

  if (!result.rows.length) {
    const error = new Error(
      `${checkerType} has not been configured in AMG pricing.`
    );
    error.statusCode = 400;
    throw error;
  }

  return validateAMGPrice(result.rows[0]);
}

router.get('/prices', async (req, res) => {
  try {
    const service = String(req.query.service || '')
      .trim()
      .toLowerCase();

    if (service === 'data') {
      const network = String(req.query.network || '')
        .trim()
        .toUpperCase();

      if (!ALLOWED_NETWORKS.includes(network)) {
        return res.status(400).json({
          success: false,
          message: 'Select a supported network.',
        });
      }

      const result = await query(
        `SELECT id, bundle_name, network, capacity, quick_price,
                provider_available, provider_checked_at
         FROM service_prices
         WHERE LOWER(service) = 'data'
           AND UPPER(network) = $1
           AND is_active = true
           AND quick_price > 0
           AND provider_price IS NOT NULL
           AND quick_price >= provider_price
         ORDER BY capacity ASC`,
        [network]
      );

      const products = result.rows.map(row => ({
        id: row.id,
        name: row.bundle_name,
        bundleName: row.bundle_name,
        network: row.network,
        capacity: Number(row.capacity),
        price: Number(row.quick_price),
        inStock: row.provider_available === true,
        availabilityCheckedAt: row.provider_checked_at || null,
        currency: 'GHS',
      }));

      return res.json({
        success: true,
        service: 'data',
        network,
        products,
        prices: products,
      });
    }

    if (service === 'checker') {
      const result = await query(
        `SELECT id, bundle_name, checker_type, quick_price,
                provider_available, provider_checked_at
         FROM service_prices
         WHERE LOWER(service) = 'checker'
           AND is_active = true
           AND quick_price > 0
           AND provider_price IS NOT NULL
           AND quick_price >= provider_price
         ORDER BY checker_type ASC`
      );

      const products = result.rows.map(row => ({
        id: row.id,
        name: row.bundle_name,
        bundleName: row.bundle_name,
        checkerType: row.checker_type,
        price: Number(row.quick_price),
        currency: 'GHS',
      }));

      return res.json({
        success: true,
        service: 'checker',
        products,
        prices: products,
      });
    }

    return res.status(400).json({
      success: false,
      message: 'Unsupported pricing service.',
    });
  } catch (error) {
    console.error('AMG quick pricing error:', error.message);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: customerSafeErrorMessage(error, 'AMG prices could not be loaded right now. Please try again.'),
    });
  }
});

// --------------------------------------------------
// DATAMART CHECKER STOCK
// --------------------------------------------------

async function checkCheckerStock(checkerType) {
  const result = await dataMartRequest('/api/checkers/products', {
    method: 'GET',
  });

  if (!result.ok || !(result.body?.status === 'success' || result.body?.success === true)) {
    const error = new Error(
      getErrorMessage(result.body, 'Could not check result-checker stock.')
    );

    error.statusCode = result.statusCode;
    throw error;
  }

  const rawProducts = result.body?.data;

  const products = Array.isArray(rawProducts)
    ? rawProducts
    : Array.isArray(rawProducts?.products)
      ? rawProducts.products
      : [];

  const product = products.find(item => {
    const name = String(
      item.checkerType ||
      item.type ||
      item.name ||
      item.product ||
      ''
    ).toUpperCase();

    return name === checkerType || name.includes(checkerType);
  });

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
// DATAMART DATA PURCHASE
// --------------------------------------------------

async function purchaseData({ phone, network, capacity, providerReference }) {
  const result = await dataMartRequest('/api/developer/purchase', {
    method: 'POST',
    headers: {
      'X-Idempotency-Key': providerReference,
    },
    body: JSON.stringify({
      phoneNumber: phone,
      network,
      capacity: String(capacity),
      gateway: 'wallet',
      ref: providerReference,
    }),
  });

  if (!result.ok || !(result.body?.status === 'success' || result.body?.success === true)) {
    const error = new Error(
      getErrorMessage(result.body, 'DataMart data purchase failed.')
    );

    error.statusCode = result.statusCode;
    error.providerBody = result.body;
    throw error;
  }

  const orderStatus = extractDataMartOrderStatus(result.body);

  if (orderStatus !== 'completed') {
    const error = new Error(
      'DataMart accepted the request but has not confirmed completed delivery.'
    );

    error.uncertain = true;
    error.providerBody = result.body;
    throw error;
  }

  return result.body;
}

// --------------------------------------------------
// DATAMART CHECKER PURCHASE
// --------------------------------------------------

async function purchaseChecker({ phone, checkerType, reference }) {
  await checkCheckerStock(checkerType);

  const result = await dataMartRequest('/api/checkers/purchase', {
    method: 'POST',
    headers: {
      'X-Idempotency-Key': reference,
    },
    body: JSON.stringify({
      checkerType,
      phoneNumber: phone,
      ref: reference,
      skipSms: true,
    }),
  });

  if (!result.ok || !(result.body?.status === 'success' || result.body?.success === true)) {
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
// INITIALIZE QUICK PURCHASE PAYSTACK PAYMENT
// --------------------------------------------------


/*
 * Quick Purchase remains available to guests. When a valid AMG session token
 * is supplied, attach the account ID so the payment record belongs to that
 * customer. Invalid supplied tokens are rejected rather than silently
 * creating an unlinked guest order.
 */
async function optionalAuth(req, res, next) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';

  if (!token) return next();

  let decoded;
  try {
    decoded = verifyToken(token);
  } catch {
    return res.status(401).json({
      success: false,
      message: 'Your session has expired. Please log in again.',
    });
  }

  try {
    const result = await query(
      'SELECT id, role, blocked FROM users WHERE id = $1 LIMIT 1',
      [decoded.id]
    );
    if (!result.rows.length) {
      return res.status(401).json({
        success: false,
        message: 'Your AMG account could not be found. Please log in again.',
      });
    }
    if (result.rows[0].blocked) {
      return res.status(403).json({
        success: false,
        message: 'This AMG account has been blocked. Contact support.',
      });
    }

    req.user = { id: result.rows[0].id, role: result.rows[0].role || 'user' };
    return next();
  } catch (error) {
    console.error('Quick Purchase optional authentication:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Your AMG account could not be verified right now.',
    });
  }
}

router.post('/init', optionalAuth, async (req, res) => {
  try {
    const {
      email,
      phone,
      service,
      purpose,
      bundle,
      network,
      preview,
      expectedPaymentTotal,
    } = req.body || {};

    const normService = String(service || purpose || 'data')
      .trim()
      .toLowerCase();

    if (['wallet', 'topup', 'top-up', 'deposit'].includes(normService)) {
      return res.status(400).json({
        success: false,
        message: 'Use wallet top-up for funding your wallet.',
      });
    }

    if (!['data', 'checker', 'waec', 'bece'].includes(normService)) {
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

    // Quick Purchase is identified by its recipient number, not a shared
    // operator mailbox or a customer-supplied email address. Paystack requires
    // an email-shaped customer identifier, so use the normalized recipient
    // number as a stable AMG reference address.
    const userEmail = `${recipientPhone}@amgapp.com`;

    const bundleData = getBundleObject(bundle);
    const userId = req.user?.id || null;

    let product;
    let canonicalService;
    let normNetwork = null;
    let capacity = null;
    let checkerType = null;

    if (normService === 'data') {
      normNetwork = String(network || '')
        .trim()
        .toUpperCase();

      if (!ALLOWED_NETWORKS.includes(normNetwork)) {
        return res.status(400).json({
          success: false,
          message: 'Select a supported data network.',
        });
      }

      capacity = getCapacity(bundleData);

      if (!capacity) {
        return res.status(400).json({
          success: false,
          message: 'Select a valid data bundle.',
        });
      }

      product = await getAMGDataPrice(normNetwork, capacity);
      canonicalService = 'data';
    } else {
      checkerType = getCheckerType(bundleData);

      if (!checkerType) {
        return res.status(400).json({
          success: false,
          message: 'Select WAEC or BECE result checker.',
        });
      }

      product = await getAMGCheckerPrice(checkerType);
      await checkCheckerStock(checkerType);
      canonicalService = 'checker';
    }

    const sellingPrice = product.sellingPrice;
    const providerCost = product.providerPrice;

    if (toPesewas(sellingPrice) <= 0) {
      return res.status(503).json({
        success: false,
        message: 'AMG selling price is not configured correctly.',
      });
    }

    const quote = quotePaystackFee(sellingPrice);

    // Preview is deliberately side-effect free: no pending row and no
    // Paystack authorization session is created until the customer confirms.
    if (preview === true) {
      return res.json({
        success: true,
        preview: true,
        productName: product.bundle_name,
        ...quote,
      });
    }

    // Compare against the previously displayed total, but never trust it as
    // the amount to charge. This server-generated quote remains authoritative.
    if (
      expectedPaymentTotal !== undefined &&
      !matchesPaystackQuote(expectedPaymentTotal, quote)
    ) {
      return res.status(409).json({
        success: false,
        quoteUpdated: true,
        message: 'The payment total has changed. Review the updated breakdown before continuing.',
        ...quote,
      });
    }

    // The MTN beneficiary check runs only after the customer confirms the quote,
    // and before AMG creates a Paystack session or accepts payment.
    const mtnVerification =
      canonicalService === 'data' &&
      normNetwork === 'YELLO' &&
      isMtnVerificationEnabled()
        ? await verifyMtnDataOrder({ phone: recipientPhone, capacity })
        : null;

    const reference = `AMG-${crypto.randomUUID()}`;
    // This provider lookup key is separate from the customer's AMG order ID.
    const providerReference = canonicalService === 'data'
      ? `AMG-BUY-PROVIDER-${crypto.randomUUID()}`
      : null;

    const savedBundle = {
      productId: product.id,
      bundleName: product.bundle_name,
      network: normNetwork,
      capacity,
      checkerType,
      customerPrice: sellingPrice,
      providerCost,
      mtnVerification: mtnVerification ? {
        servable: mtnVerification.servable,
        recommendation: mtnVerification.recommendation,
        activationRequired: mtnVerification.activationRequired,
        notice: mtnVerification.notice,
        checkedAt: mtnVerification.checkedAt,
        cached: mtnVerification.cached,
      } : null,
    };

    const callbackUrl =
      `${FRONTEND_URL}/verify.html?ref=${encodeURIComponent(reference)}`;

    await query(
      `INSERT INTO pending_payments
        (
          reference, user_id, email, phone, amount,
          payment_total, paystack_fee_estimate, paystack_fee_rate,
          service, bundle, status, network,
          provider_cost, profit, payment_status, delivery_status,
          provider_reference
        )
       VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending',
         $11, $12, $13, 'pending', 'pending', $14)`,
      [
        reference,
        userId,
        userEmail,
        recipientPhone,
        sellingPrice,
        quote.paymentTotal,
        quote.paystackFee,
        quote.feeRate,
        canonicalService,
        JSON.stringify(savedBundle),
        normNetwork,
        providerCost,
        null,
        providerReference,
      ]
    );

    try {
      const initialized = await paystackInit({
        email: userEmail,
        amountGHS: quote.paymentTotal,
        reference,
        callback_url: callbackUrl,
        metadata: {
          userId,
          phone: recipientPhone,
          service: canonicalService,
          network: normNetwork,
          checkerType,
          productId: product.id,
          principalAmount: sellingPrice,
          paystackFee: quote.paystackFee,
          paymentTotal: quote.paymentTotal,
        },
      });

      if (!initialized.authorization_url) {
        throw new Error('Paystack did not return an authorization URL.');
      }

      return res.json({
        success: true,
        authorization_url: initialized.authorization_url,
        reference: initialized.reference || reference,
        amount: sellingPrice,
        principalAmount: sellingPrice,
        paystackFee: quote.paystackFee,
        feeAdjustment: quote.feeAdjustment,
        feeRecovery: quote.feeRecovery,
        paymentTotal: quote.paymentTotal,
        feeRate: quote.feeRate,
        mtnActivationNotice: mtnVerification?.notice || null,
        currency: 'GHS',
      });
    } catch (error) {
      await query(
        `UPDATE pending_payments
         SET status = 'init_failed',
             payment_status = 'init_failed',
             updated_at = NOW()
         WHERE reference = $1
           AND status = 'pending'`,
        [reference]
      );

      console.error('Paystack initialization error:', error.message);

      return res.status(502).json({
        success: false,
        message: 'Could not initialize payment. Please try again.',
      });
    }
  } catch (error) {
    console.error('Paystack init error:', error.message);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: customerSafeErrorMessage(error, 'We could not prepare this purchase right now. Please try again.'),
    });
  }
});

// --------------------------------------------------
// RECORD VERIFIED QUICK PURCHASE IN ADMIN LEDGER
// --------------------------------------------------

async function recordPaidPurchase(client, row) {
  const service = String(row.service || '').toLowerCase();

  if (!['data', 'checker'].includes(service)) return;

  const bundle = getBundleObject(row.bundle);
  const productName = getProductName(row, bundle);
  const transactionStatus = getQuickPurchaseTransactionStatus(row);

  const title = service === 'data'
    ? 'Quick Purchase - Data Bundle'
    : 'Quick Purchase - Result Checker';

  await client.query(
    `INSERT INTO transactions
      (
        id, user_id, type, title, subtitle,
        reference, amount, status, provider_cost, profit,
        provider_reference, provider_response, actual_provider_cost,
        provider_reported_price, actual_provider_cost_status,
        actual_provider_cost_source, actual_provider_balance_before,
        actual_provider_balance_after, actual_provider_cost_confirmed_at,
        created_at
      )
     SELECT
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12::jsonb, $13, $14, $15,
        $16, $17, $18, $19, COALESCE($20, NOW())
     WHERE NOT EXISTS (
        SELECT 1
        FROM transactions
        WHERE reference = $6
     )`,
    [
      crypto.randomUUID(),
      row.user_id,
      service,
      title,
      `Quick Purchase: ${productName} | To ${row.phone || 'Unknown'}`,
      row.reference,
      -Math.abs(Number(row.amount)),
      transactionStatus,
      Number(row.provider_cost || 0),
      transactionStatus === 'success' && row.actual_provider_cost_status === 'confirmed'
        ? Math.abs(Number(row.amount)) - Number(row.actual_provider_cost)
        : null,
      row.provider_reference || null,
      row.provider_response ? JSON.stringify(row.provider_response) : null,
      row.actual_provider_cost_status === 'confirmed' ? Number(row.actual_provider_cost) : null,
      row.provider_reported_price === null || row.provider_reported_price === undefined ? null : Number(row.provider_reported_price),
      row.actual_provider_cost_status || 'unknown',
      row.actual_provider_cost_source || null,
      row.actual_provider_balance_before ?? null,
      row.actual_provider_balance_after ?? null,
      row.actual_provider_cost_confirmed_at || null,
      row.created_at || null,
    ]
  );

  // Reconcile legacy rows too: payment confirmation alone is not a sale.
  // Only a provider-confirmed delivery may be counted as successful.
  await client.query(
    `UPDATE transactions
     SET status = CASE
       WHEN status = 'refunded' THEN status
       WHEN $2 = 'success' THEN 'success'
       ELSE $2
     END,
     provider_reference = COALESCE(provider_reference, $3),
     provider_response = COALESCE(provider_response, $4::jsonb),
     actual_provider_cost = COALESCE($5, actual_provider_cost),
     provider_reported_price = COALESCE($6, provider_reported_price),
     actual_provider_cost_status = CASE
       WHEN $7 IN ('confirmed','reported_only','mismatch') THEN $7
       ELSE actual_provider_cost_status
     END,
     actual_provider_cost_source = COALESCE($8, actual_provider_cost_source),
     actual_provider_balance_before = COALESCE($9, actual_provider_balance_before),
     actual_provider_balance_after = COALESCE($10, actual_provider_balance_after),
     actual_provider_cost_confirmed_at = COALESCE($11, actual_provider_cost_confirmed_at),
     profit = CASE
       WHEN $2 = 'success' AND $7 = 'confirmed' AND $5 IS NOT NULL
       THEN ROUND(ABS(amount) - $5, 2)
       ELSE NULL
     END
     WHERE reference = $1`,
    [
      row.reference,
      transactionStatus,
      row.provider_reference || null,
      row.provider_response ? JSON.stringify(row.provider_response) : null,
      row.actual_provider_cost_status === 'confirmed' ? Number(row.actual_provider_cost) : null,
      row.provider_reported_price ?? null,
      row.actual_provider_cost_status || 'unknown',
      row.actual_provider_cost_source || null,
      row.actual_provider_balance_before ?? null,
      row.actual_provider_balance_after ?? null,
      row.actual_provider_cost_confirmed_at || null,
    ]
  );

  if (transactionStatus === 'success') {
    const transaction = await client.query(
      `SELECT id, status
       FROM transactions
       WHERE reference = $1
       LIMIT 1`,
      [row.reference]
    );

    const savedTransaction = transaction.rows[0];
    if (savedTransaction?.status === 'success') {
      const network = String(bundle.network || row.network || '').toUpperCase() || null;
      const checkerType = getCheckerType(bundle);

      await recordBusinessPurchaseLedger(client, {
        transactionId: savedTransaction.id,
        reference: row.reference,
        userId: row.user_id,
        service,
        sellingPrice: Math.abs(Number(row.amount)),
        providerCost: row.actual_provider_cost_status === 'confirmed'
          ? Number(row.actual_provider_cost)
          : 0,
        network,
        checkerType,
        phone: row.phone || null,
        sourceType: 'quick_purchase',
      });
    }
  }
}

// --------------------------------------------------
// SAVE SUCCESSFUL DELIVERY
// --------------------------------------------------

async function saveDeliveredOrder(reference, providerResult) {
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

    if (row.status === 'delivered' || row.status === 'done') {
      await recordPaidPurchase(client, row);

      return {
        alreadyDelivered: true,
        row,
      };
    }

    if (row.payment_status !== 'paid') {
      throw new Error(
        'Cannot mark delivery complete before payment is confirmed.'
      );
    }

    if (row.status !== 'processing') {
      throw new Error(`Unexpected payment state: ${row.status}`);
    }

    const previousBundle = getBundleObject(row.bundle);

    const savedBundle = {
      ...previousBundle,
      provider: providerResult,
    };

    const providerReference =
      getProviderOrderReference(
        providerResult,
        reference,
        row.provider_reference || null
      ) || row.provider_reference || null;
    const costEvidence = extractActualProviderCost(providerResult);

    const update = await client.query(
      `UPDATE pending_payments
       SET status = 'delivered',
           payment_status = 'paid',
           delivery_status = 'delivered',
           bundle = $2,
           provider_reference = CASE
             WHEN provider_reference = reference THEN $3
             ELSE COALESCE($3, provider_reference)
           END,
           provider_response = $4,
           provider_error = NULL,
           actual_provider_cost = CASE WHEN $5 = 'confirmed' THEN $6 ELSE actual_provider_cost END,
           provider_reported_price = COALESCE($7, provider_reported_price),
           actual_provider_cost_status = CASE
             WHEN $5 = 'confirmed' THEN 'confirmed'
             WHEN $5 IN ('reported_only','mismatch')
               AND actual_provider_cost_status <> 'confirmed' THEN $5
             ELSE actual_provider_cost_status
           END,
           actual_provider_cost_source = COALESCE($8, actual_provider_cost_source),
           actual_provider_balance_before = COALESCE($9, actual_provider_balance_before),
           actual_provider_balance_after = COALESCE($10, actual_provider_balance_after),
           actual_provider_cost_confirmed_at = CASE
             WHEN $5 = 'confirmed' THEN COALESCE(actual_provider_cost_confirmed_at, NOW())
             ELSE actual_provider_cost_confirmed_at
           END,
           profit = CASE
             WHEN ($5 = 'confirmed' AND $6 IS NOT NULL)
               OR (actual_provider_cost_status = 'confirmed' AND actual_provider_cost IS NOT NULL)
             THEN ROUND(amount - COALESCE($6, actual_provider_cost), 2)
             ELSE NULL
           END,
           delivered_at = COALESCE(delivered_at, NOW()),
           updated_at = NOW()
       WHERE reference = $1
       RETURNING *`,
      [
        reference,
        JSON.stringify(savedBundle),
        providerReference,
        JSON.stringify(providerResult),
        costEvidence.status,
        costEvidence.actualProviderCost,
        costEvidence.reportedPrice,
        costEvidence.source,
        costEvidence.balanceBefore,
        costEvidence.balanceAfter,
      ]
    );

    const updatedRow = update.rows[0];

    await recordPaidPurchase(client, updatedRow);

    return {
      delivered: true,
      row: updatedRow,
    };
  });
}


async function refreshPaystackFeeIfMissing(pending) {
  if (
    !pending ||
    pending.payment_status !== 'paid' ||
    String(pending.paystack_fee_status || 'unknown') !== 'unknown'
  ) {
    return pending;
  }

  try {
    const reference = String(pending.reference || '');
    const verified = await paystackVerify(reference);
    const expectedPesewas = toPesewas(pending.payment_total ?? pending.amount);
    const paidPesewas = toPesewas(verified.amountGHS);

    if (
      !verified.paid ||
      verified.reference !== reference ||
      String(verified.currency || '').toUpperCase() !== 'GHS' ||
      !Number.isFinite(expectedPesewas) ||
      expectedPesewas <= 0 ||
      paidPesewas !== expectedPesewas
    ) {
      return pending;
    }

    await withTransaction(async client => {
      const locked = await client.query(
        `SELECT payment_status, paystack_fee_status
         FROM pending_payments
         WHERE reference = $1
         FOR UPDATE`,
        [reference]
      );

      if (
        locked.rows[0]?.payment_status === 'paid' &&
        String(locked.rows[0]?.paystack_fee_status || 'unknown') === 'unknown'
      ) {
        await recordPaystackPaymentFee(client, {
          reference,
          feePesewas: verified.feePesewas,
          channel: verified.channel,
        });
      }
    });

    const refreshed = await query(
      `SELECT *
       FROM pending_payments
       WHERE reference = $1
       LIMIT 1`,
      [reference]
    );
    return refreshed.rows[0] || pending;
  } catch (error) {
    // A fee lookup must never turn a previously verified customer payment
    // into a failed request. The fee remains explicitly unconfirmed.
    console.warn('Could not refresh Paystack payment fee:', {
      reference: pending.reference,
      message: error.message,
    });
    return pending;
  }
}

// --------------------------------------------------
// VERIFY PAYSTACK PAYMENT AND PROCESS DELIVERY
// --------------------------------------------------

async function handleVerify(req, res) {
  const reference =
    req.params.reference ||
    req.body?.reference ||
    req.body?.ref ||
    req.query?.reference ||
    req.query?.ref;

  if (
    !reference ||
    typeof reference !== 'string' ||
    reference.length > 150
  ) {
    return res.status(400).json({
      success: false,
      message: 'A valid payment reference is required.',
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

    // Backfill Paystack's provider-reported charge fee for already-paid
    // records created before fee tracking was introduced.
    if (pending.payment_status === 'paid') {
      pending = await refreshPaystackFeeIfMissing(pending);
    }

    let service = String(pending.service || '').toLowerCase();
    let bundle = getBundleObject(pending.bundle);

    // ----------------------------------------------
    // ALREADY PAID: DO NOT CHARGE OR PURCHASE AGAIN
    // ----------------------------------------------

    if (pending.payment_status === 'paid') {
      if (service === 'wallet') {
        return res.json({
          success: true,
          reference,
          paymentStatus: 'paid',
          deliveryStatus: 'not_applicable',
          message: 'This payment has already been processed.',
          amount: Number(pending.amount),
          type: 'wallet-topup',
        });
      }

      const repaired = await withTransaction(async client => {
        const locked = await client.query(
          `SELECT *
           FROM pending_payments
           WHERE reference = $1
           FOR UPDATE`,
          [reference]
        );

        if (!locked.rows.length) return null;

        const row = locked.rows[0];

        if (row.payment_status === 'paid') {
          await recordPaidPurchase(client, row);
        }

        return row;
      });

      if (repaired) {
        pending = repaired;
        bundle = getBundleObject(pending.bundle);
        service = String(pending.service || '').toLowerCase();
      }

      if (pending.status === 'delivered' || pending.status === 'done') {
        const providerData = getStoredObject(bundle.provider?.data);

        return res.json({
          ...paymentResponse(
            reference,
            'paid',
            'delivered',
            'Your purchase has already been processed.'
          ),
          alreadyVerified: true,
          amount: Number(pending.amount),
          service,
          serialNumber: providerData.serialNumber || null,
          pin: providerData.pin || null,
          ...receiptDetails(pending, 'delivered', providerData),
        });
      }

      // Result checkers do not have the same customer-facing status endpoint;
      // retry/check the stable refund reference for a previously failed card order.
      if (
        service === 'checker' &&
        ['failed', 'refunded', 'cancelled'].includes(String(pending.delivery_status || '').toLowerCase())
      ) {
        pending = await ensureQuickPurchaseRefund(pending);
      }

      // Refresh the existing order. No new purchase is made.
      if (service === 'data') {
        try {
          const refreshedOrder = await refreshExistingDataOrder(reference);
          if (refreshedOrder.deliveryStatus === 'delivered') {
            await sendDeliveryConfirmation(refreshedOrder.row).catch(error => {
              console.error('AMG delivery email dispatch failed:', { reference, message: error.message });
            });
          }

          pending = refreshedOrder.row;
          bundle = getBundleObject(pending.bundle);

          const refreshedProviderData =
            refreshedOrder.providerData ||
            getStoredObject(bundle.provider?.data);

          const currentDelivery = refreshedOrder.deliveryStatus;

          if (['failed', 'refunded', 'cancelled'].includes(currentDelivery)) {
            pending = await ensureQuickPurchaseRefund({
              ...pending,
              delivery_status: currentDelivery,
            });
          }

          if (currentDelivery === 'delivered') {
            return res.json({
              ...paymentResponse(
                reference,
                'paid',
                'delivered',
                'Your delivery has been confirmed successfully.'
              ),
              alreadyVerified: true,
              amount: Number(pending.amount),
              service,
              ...receiptDetails(
                pending,
                'delivered',
                refreshedProviderData
              ),
            });
          }

          if (
            ['failed', 'refunded', 'cancelled'].includes(currentDelivery)
          ) {
            const message = getPaystackRefundMessage(pending.paystack_refund_status);

            return res.json({
              ...paymentResponse(
                reference,
                'paid',
                currentDelivery,
                message
              ),
              amount: Number(pending.amount),
              service,
              ...receiptDetails(
                pending,
                currentDelivery,
                refreshedProviderData
              ),
            });
          }

          return res.json({
            ...paymentResponse(
              reference,
              'paid',
              'processing',
              'Your payment is confirmed. Your order is still being processed.'
            ),
            amount: Number(pending.amount),
            service,
            ...receiptDetails(
              pending,
              'processing',
              refreshedProviderData
            ),
          });
        } catch (statusError) {
          console.error('DataMart status refresh failed:', {
            reference,
            message: statusError.message,
            statusCode: statusError.statusCode || null,
          });

          const latest = await query(
            `SELECT *
             FROM pending_payments
             WHERE reference = $1
             LIMIT 1`,
            [reference]
          );

          if (latest.rows.length) {
            pending = latest.rows[0];
            bundle = getBundleObject(pending.bundle);
          }

          const savedDelivery =
            pending.delivery_status || 'processing';

          if (['failed', 'refunded', 'cancelled'].includes(savedDelivery)) {
            pending = await ensureQuickPurchaseRefund({
              ...pending,
              delivery_status: savedDelivery,
            });
          }

          return res.json({
            ...paymentResponse(
              reference,
              'paid',
              savedDelivery,
              'Your payment is confirmed. We could not refresh delivery status right now. Please check again shortly.'
            ),
            amount: Number(pending.amount),
            service,
            ...receiptDetails(
              pending,
              savedDelivery,
              getStoredObject(bundle.provider?.data)
            ),
          });
        }
      }

      const savedDelivery = pending.delivery_status || 'processing';
      if (['failed', 'refunded', 'cancelled'].includes(savedDelivery)) {
        pending = await ensureQuickPurchaseRefund(pending);
      }

      return res.json({
        ...paymentResponse(
          reference,
          'paid',
          savedDelivery,
          ['failed', 'refunded', 'cancelled'].includes(savedDelivery)
            ? getPaystackRefundMessage(pending.paystack_refund_status)
            : 'Your payment is confirmed. Your order is awaiting delivery reconciliation.'
        ),
        amount: Number(pending.amount),
        service,
        ...receiptDetails(
          pending,
          savedDelivery,
          getStoredObject(bundle.provider?.data)
        ),
      });
    }

    // ----------------------------------------------
    // VERIFY WITH PAYSTACK
    // ----------------------------------------------

    const verified = await paystackVerify(reference);

    if (!verified.paid) {
      return res.status(400).json({
        success: false,
        paymentStatus: 'unpaid',
        deliveryStatus: 'pending',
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
      return res.status(400).json({
        success: false,
        message: 'Payment currency must be GHS.',
      });
    }

    // New rows verify against the gross Paystack amount. Older pending rows
    // have no payment_total and continue to verify against their original amount.
    const expectedPesewas = toPesewas(
      pending.payment_total ?? pending.amount
    );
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
        message: 'Verified amount does not match the expected checkout total.',
      });
    }

    const paidTotal = paidPesewas / 100;
    const principalAmount = Number(pending.amount);
    const actualPaystackFee = Number.isSafeInteger(verified.feePesewas)
      ? verified.feePesewas / 100
      : null;

    // ----------------------------------------------
    // LEGACY WALLET PAYMENT SUPPORT
    // ----------------------------------------------

    if (service === 'wallet') {
      const walletResult = await withTransaction(async client => {
        const locked = await client.query(
          `SELECT *
           FROM pending_payments
           WHERE reference = $1
           FOR UPDATE`,
          [reference]
        );

        if (!locked.rows.length) {
          throw new Error('Payment not found.');
        }

        const row = locked.rows[0];

        await recordPaystackPaymentFee(client, {
          reference,
          feePesewas: verified.feePesewas,
          channel: verified.channel,
        });

        if (row.payment_status === 'paid') {
          return {
            alreadyDone: true,
            balance: null,
            paymentRecordRepaired: false,
          };
        }

        if (shouldRepairCreditedWalletTopup(row)) {
          const repaired = await client.query(
            `UPDATE pending_payments
             SET payment_status = 'paid',
                 delivery_status = 'not_applicable',
                 verified_at = COALESCE(verified_at, NOW()),
                 updated_at = NOW()
             WHERE reference = $1
               AND status = 'done'
               AND COALESCE(payment_status, 'pending') <> 'paid'
             RETURNING reference`,
            [reference]
          );
          return {
            alreadyDone: true,
            balance: null,
            paymentRecordRepaired: repaired.rowCount === 1,
          };
        }

        if (row.status !== 'pending') {
          throw new Error('Wallet payment is not pending.');
        }

        if (!row.user_id) {
          throw new Error('Wallet payment has no user.');
        }

        const updated = await client.query(
          `UPDATE users
           SET balance = COALESCE(balance, 0) + $1,
               total_deposits = COALESCE(total_deposits, 0) + $1
           WHERE id = $2
           RETURNING balance`,
          [Number(row.amount), row.user_id]
        );

        if (!updated.rows.length) {
          throw new Error('Wallet user not found.');
        }

        await client.query(
          `INSERT INTO transactions
            (id, user_id, type, amount, status, reference, created_at)
           SELECT $1, $2, 'deposit', $3, 'success', $4, NOW()
           WHERE NOT EXISTS (
             SELECT 1 FROM transactions WHERE reference = $4
           )`,
          [
            crypto.randomUUID(),
            row.user_id,
            Number(row.amount),
            reference,
          ]
        );

        await client.query(
          `UPDATE pending_payments
           SET status = 'done',
               payment_status = 'paid',
               delivery_status = 'not_applicable',
               verified_at = COALESCE(verified_at, NOW()),
               updated_at = NOW()
           WHERE reference = $1`,
          [reference]
        );

        return {
          balance: Number(updated.rows[0].balance),
        };
      });

      if (!walletResult.alreadyDone) {
        sendPushToUser(pending.user_id, {
          title:'Wallet deposit successful',
          body:'Your AMG wallet has been credited successfully.',
          url:'/wallet.html',
          tag:'amg-deposit-'+reference
        }).catch(error => console.warn('Customer deposit push failed:',error.message));
        sendPushToAdmins({
          title:'New wallet deposit',
          body:'A customer wallet deposit has been confirmed.',
          url:'/admin/transactions.html',
          tag:'amg-deposit-admin-'+reference
        }).catch(error => console.warn('Admin deposit push failed:',error.message));
      }

      return res.json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: 'not_applicable',
        message: walletResult.alreadyDone
          ? 'This wallet payment has already been processed.'
          : 'Wallet funded successfully.',
        reference,
        amount: Number(pending.amount),
        paymentTotal: paidTotal,
        paystackFee: actualPaystackFee,
        balance: walletResult.balance,
        type: 'wallet-topup',
      });
    }

    // ----------------------------------------------
    // CLAIM ORDER AND RECORD PAYMENT ATOMICALLY
    // ----------------------------------------------

    const claim = await withTransaction(async client => {
      const locked = await client.query(
        `SELECT *
         FROM pending_payments
         WHERE reference = $1
         FOR UPDATE`,
        [reference]
      );

      if (!locked.rows.length) {
        throw new Error('Payment not found.');
      }

      const row = locked.rows[0];

      await recordPaystackPaymentFee(client, {
        reference,
        feePesewas: verified.feePesewas,
        channel: verified.channel,
      });

      if (row.status === 'delivered' || row.status === 'done') {
        await recordPaidPurchase(client, row);

        return {
          alreadyDelivered: true,
          row,
        };
      }

      if (row.payment_status === 'paid') {
        await recordPaidPurchase(client, row);

        return {
          alreadyPaid: true,
          row,
        };
      }

      if (row.status !== 'pending') {
        throw new Error(
          `Cannot process payment in state ${row.status}.`
        );
      }

      const update = await client.query(
        `UPDATE pending_payments
         SET status = 'processing',
             payment_status = 'paid',
             delivery_status = 'processing',
             verified_at = COALESCE(verified_at, NOW()),
             updated_at = NOW()
         WHERE reference = $1
         RETURNING *`,
        [reference]
      );

      const paidRow = update.rows[0];

      await recordPaidPurchase(client, paidRow);

      return {
        claimed: true,
        row: paidRow,
      };
    });

    if (claim.alreadyDelivered) {
      const deliveredBundle = getBundleObject(claim.row.bundle);
      const deliveredProviderData =
        getStoredObject(deliveredBundle.provider?.data);

      return res.json({
        success: true,
        reference,
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        alreadyVerified: true,
        message: 'Your order has already been delivered.',
        amount: Number(claim.row.amount),
        service,
        serialNumber: deliveredProviderData.serialNumber || null,
        pin: deliveredProviderData.pin || null,
        ...receiptDetails(
          claim.row,
          'delivered',
          deliveredProviderData
        ),
      });
    }

    if (claim.alreadyPaid) {
      const paidRow = claim.row;
      const paidBundle = getBundleObject(paidRow.bundle);
      const savedDelivery = paidRow.delivery_status || 'processing';

      return res.json({
        ...paymentResponse(
          reference,
          'paid',
          savedDelivery,
          'Your payment is confirmed. Your order is already being processed or awaiting reconciliation.'
        ),
        amount: Number(paidRow.amount),
        service,
        ...receiptDetails(
          paidRow,
          savedDelivery,
          getStoredObject(paidBundle.provider?.data)
        ),
      });
    }

    if (!claim.claimed) {
      throw new Error('Could not claim this payment for processing.');
    }

    pending = claim.row;
    bundle = getBundleObject(pending.bundle);
    service = String(pending.service || '').toLowerCase();

    // ----------------------------------------------
    // SEND ORDER TO DATAMART
    // ----------------------------------------------

    let providerResult;

    try {
      if (service === 'data') {
        const network = String(
          bundle.network || pending.network || ''
        ).toUpperCase();

        const capacity = getCapacity(bundle);
        const recipient = normalizePhone(pending.phone);

        if (!ALLOWED_NETWORKS.includes(network) || !capacity) {
          throw new Error('Saved data bundle details are invalid.');
        }

        if (!recipient) {
          throw new Error('Saved recipient phone number is invalid.');
        }

        let providerReference = String(pending.provider_reference || '').trim();
        if (!providerReference) {
          const generatedReference = `AMG-BUY-PROVIDER-${crypto.randomUUID()}`;
          const savedReference = await query(
            `UPDATE pending_payments
             SET provider_reference = COALESCE(provider_reference, $2),
                 updated_at = NOW()
             WHERE reference = $1
             RETURNING provider_reference`,
            [reference, generatedReference]
          );
          providerReference = String(savedReference.rows[0]?.provider_reference || '').trim();
        }
        pending.provider_reference = providerReference;
        if (!providerReference) {
          throw new Error('Could not prepare the DataMart order tracking reference.');
        }

        providerResult = await purchaseData({
          phone: recipient,
          network,
          capacity,
          providerReference,
        });
      } else if (service === 'checker') {
        const checkerType = getCheckerType(bundle);
        const recipient = normalizePhone(pending.phone);

        if (!checkerType) {
          throw new Error('Saved result-checker type is invalid.');
        }

        if (!recipient) {
          throw new Error('Saved recipient phone number is invalid.');
        }

        providerResult = await purchaseChecker({
          phone: recipient,
          checkerType,
          reference,
        });
      } else {
        throw new Error('Unsupported purchase service.');
      }
    } catch (providerError) {
      console.error('DataMart purchase error:', {
        reference,
        service,
        message: providerError.message,
        statusCode: providerError.statusCode || null,
      });

      const uncertain =
        providerError.uncertain ||
        !providerError.statusCode ||
        providerError.statusCode >= 500 ||
        providerError.statusCode === 409;

      const nextStatus = uncertain
        ? 'delivery_unknown'
        : 'delivery_failed';

      const providerBody = providerError.providerBody || null;
      const providerReference =
        getProviderOrderReference(
          providerBody,
          reference,
          pending.provider_reference || null
        ) || pending.provider_reference || null;

      await withTransaction(async client => {
        const locked = await client.query(
          `SELECT *
           FROM pending_payments
           WHERE reference = $1
           FOR UPDATE`,
          [reference]
        );

        if (!locked.rows.length) return;

        const current = locked.rows[0];

        if (current.payment_status !== 'paid') return;

        const currentBundle = getBundleObject(current.bundle);

        const updatedBundle = providerBody
          ? {
              ...currentBundle,
              provider: providerBody,
            }
          : currentBundle;

        const costEvidence = extractActualProviderCost(providerBody);
        const updated = await client.query(
          `UPDATE pending_payments
           SET status = $2,
               payment_status = 'paid',
               delivery_status = $3,
               bundle = $4,
               provider_reference = CASE
             WHEN provider_reference = reference THEN $5
             ELSE COALESCE(provider_reference, $5)
           END,
               provider_error = $6,
               provider_response = COALESCE($7, provider_response),
               actual_provider_cost = CASE WHEN $8 = 'confirmed' THEN $9 ELSE actual_provider_cost END,
               provider_reported_price = COALESCE($10, provider_reported_price),
               actual_provider_cost_status = CASE
                 WHEN $8 = 'confirmed' THEN 'confirmed'
                 WHEN $8 IN ('reported_only','mismatch')
                   AND actual_provider_cost_status <> 'confirmed' THEN $8
                 ELSE actual_provider_cost_status
               END,
               actual_provider_cost_source = COALESCE($11, actual_provider_cost_source),
               actual_provider_balance_before = COALESCE($12, actual_provider_balance_before),
               actual_provider_balance_after = COALESCE($13, actual_provider_balance_after),
               actual_provider_cost_confirmed_at = CASE
                 WHEN $8 = 'confirmed' THEN COALESCE(actual_provider_cost_confirmed_at, NOW())
                 ELSE actual_provider_cost_confirmed_at
               END,
               profit = NULL,
               updated_at = NOW()
           WHERE reference = $1
           RETURNING *`,
          [
            reference,
            nextStatus,
            uncertain ? 'processing' : 'failed',
            JSON.stringify(updatedBundle),
            providerReference,
            providerError.message,
            providerBody ? JSON.stringify(providerBody) : null,
            costEvidence.status,
            costEvidence.actualProviderCost,
            costEvidence.reportedPrice,
            costEvidence.source,
            costEvidence.balanceBefore,
            costEvidence.balanceAfter,
          ]
        );

        const updatedRow = updated.rows[0] || current;
        await recordPaidPurchase(client, updatedRow);

        if (costEvidence.status === 'confirmed') {
          const transaction = await client.query(
            `SELECT id FROM transactions WHERE reference = $1 LIMIT 1`,
            [reference]
          );
          if (transaction.rows[0]?.id) {
            await recordPendingProviderCost(client, {
              transactionId: transaction.rows[0].id,
              reference,
              userId: current.user_id,
              service,
              network: String(updatedRow.network || currentBundle.network || '').toUpperCase() || null,
              phone: updatedRow.phone || current.phone || null,
              sourceType: 'quick_purchase',
              evidence: costEvidence,
            });
          }
        }
      });

      const latest = await query(
        `SELECT *
         FROM pending_payments
         WHERE reference = $1
         LIMIT 1`,
        [reference]
      );

      let failedRow = latest.rows[0] || pending;
      if (!uncertain) {
        failedRow = await ensureQuickPurchaseRefund({
          ...failedRow,
          delivery_status: 'failed',
        });
      }
      const failedBundle = getBundleObject(failedRow.bundle);

      return res.status(200).json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: uncertain ? 'processing' : 'failed',
        message: uncertain
          ? 'Your payment is confirmed, but delivery could not yet be confirmed. Please check the order status again shortly or contact AMG Support with your reference. Do not pay again.'
          : getPaystackRefundMessage(failedRow.paystack_refund_status),
        reference,
        amount: Number(failedRow.amount),
        service,
        ...receiptDetails(
          failedRow,
          uncertain ? 'processing' : 'failed',
          getStoredObject(failedBundle.provider?.data)
        ),
      });
    }

    // ----------------------------------------------
    // SAVE CONFIRMED DELIVERY
    // ----------------------------------------------

    const extractedProviderReference =
      getProviderOrderReference(providerResult, reference);

    console.info('AMG DataMart purchase accepted:', {
      amgReference: reference,
      providerReference: extractedProviderReference,
      providerReferenceCaptured: Boolean(extractedProviderReference),
    });

    const saved = await saveDeliveredOrder(reference, providerResult);
    const providerData = getProviderData(providerResult);

    const latest = await query(
      `SELECT *
       FROM pending_payments
       WHERE reference = $1
       LIMIT 1`,
      [reference]
    );

    const deliveredRow = latest.rows[0] || saved.row || pending;
    await sendDeliveryConfirmation(deliveredRow).catch(error => {
      console.error('AMG delivery email dispatch failed:', { reference, message: error.message });
    });

    return res.json({
      success: true,
      paymentStatus: 'paid',
      deliveryStatus: 'delivered',
      alreadyVerified: Boolean(saved.alreadyDelivered),
      message: 'Payment confirmed and your order was completed successfully.',
      reference,
      amount: principalAmount,
      paymentTotal: paidTotal,
      paystackFee: actualPaystackFee,
      service,
      serialNumber: providerData.serialNumber || null,
      pin: providerData.pin || null,
      order: {
        // The browser receives AMG's purchase reference only. The separate
        // DataMart tracking reference stays private for server-side status checks.
        orderReference: reference,
        orderStatus: providerData.orderStatus || 'completed',
        network: providerData.network || bundle.network || null,
        capacity: providerData.capacity || bundle.capacity || null,
        checkerType: providerData.checkerType || bundle.checkerType || null,
        serialNumber: providerData.serialNumber || null,
        pin: providerData.pin || null,
      },
      ...receiptDetails(
        deliveredRow,
        'delivered',
        providerData
      ),
    });
  } catch (error) {
    console.error('Paystack verify error:', error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: 'We could not refresh your payment or delivery status just now. Your AMG reference remains safe; please try again or contact AMG Support.',
    });
  }
}

// --------------------------------------------------
// PAYSTACK WEBHOOK
// Signature is verified against the exact raw request bytes.
// --------------------------------------------------

router.post('/webhook', async (req, res) => {
  try {
    const secret = String(process.env.PAYSTACK_SECRET_KEY || '');
    const signature = String(req.get('x-paystack-signature') || '');
    const rawBody = req.rawBody;

    if (!secret) {
      return res.status(503).json({
        success: false,
        message: 'Paystack webhook verification is not configured.'
      });
    }

    if (!Buffer.isBuffer(rawBody) || !/^[a-f0-9]{128}$/i.test(signature)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Paystack webhook request.'
      });
    }

    const expectedSignature = crypto
      .createHmac('sha512', secret)
      .update(rawBody)
      .digest();
    const receivedSignature = Buffer.from(signature, 'hex');

    if (
      receivedSignature.length !== expectedSignature.length ||
      !crypto.timingSafeEqual(expectedSignature, receivedSignature)
    ) {
      return res.status(401).json({
        success: false,
        message: 'Invalid Paystack webhook signature.'
      });
    }

    const event = req.body || {};
    const eventName = String(event.event || '');

    // Refund lifecycle events are authoritative for the customer refund state.
    if (eventName.startsWith('refund.')) {
      const refundData = event.data || {};
      const paymentReference = String(refundData.transaction_reference || '').trim();
      if (!paymentReference || paymentReference.length > 150) {
        return res.sendStatus(200);
      }

      const suffixStatus = eventName.slice('refund.'.length);
      const refundStatus = normalizePaystackRefundStatus(
        refundData.status || suffixStatus
      );
      const amountPesewas = Number(refundData.amount);
      const refundReference = String(
        refundData.refund_reference || refundData.reference || ''
      ).trim();

      await withTransaction(async client => {
        const locked = await client.query(
          `SELECT paystack_refund_status
           FROM pending_payments
           WHERE reference = $1
           FOR UPDATE`,
          [paymentReference]
        );
        if (!locked.rows.length) return;

        const currentStatus = String(
          locked.rows[0].paystack_refund_status || 'not_requested'
        );
        const nextStatus = keepNewestPaystackRefundStatus(
          currentStatus,
          refundStatus
        );

        await client.query(
          `UPDATE pending_payments
           SET paystack_refund_reference = COALESCE(paystack_refund_reference, $2),
               paystack_refund_status = $3,
               paystack_refund_amount = CASE
                 WHEN $4 > 0 THEN $4::numeric / 100
                 ELSE paystack_refund_amount
               END,
               paystack_refund_response = $5::jsonb,
               paystack_refund_error = NULL,
               paystack_refund_updated_at = NOW(),
               paystack_refunded_at = CASE
                 WHEN $3 = 'processed' THEN COALESCE(paystack_refunded_at, NOW())
                 ELSE paystack_refunded_at
               END,
               updated_at = NOW()
           WHERE reference = $1`,
          [
            paymentReference,
            refundReference || makePaystackRefundReference(paymentReference),
            nextStatus,
            Number.isSafeInteger(amountPesewas) ? amountPesewas : null,
            JSON.stringify(refundData),
          ]
        );
      });

      return res.sendStatus(200);
    }

    if (eventName !== 'charge.success') {
      return res.sendStatus(200);
    }

    const reference = event.data?.reference;
    if (
      typeof reference !== 'string' ||
      !reference.trim() ||
      reference.length > 150
    ) {
      return res.sendStatus(200);
    }

    const payment = await query(
      `SELECT reference
       FROM pending_payments
       WHERE reference = $1
       LIMIT 1`,
      [reference]
    );

    // Unknown references are acknowledged; AMG has no matching payment to process.
    if (!payment.rows.length) {
      return res.sendStatus(200);
    }

    // Do not trust the event payload for amount, currency or payment status.
    // handleVerify calls Paystack's API and applies the existing row locks.
    return handleVerify({
      params: {},
      body: { reference },
      query: {}
    }, res);
  } catch (error) {
    console.error('Paystack webhook processing error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Paystack webhook processing failed.'
    });
  }
});

// --------------------------------------------------

/* --------------------------------------------------
   PUBLIC QUICK PURCHASE TRACKING
-------------------------------------------------- */
router.get('/track', async (req, res) => {
  try {
    const reference = String(req.query.reference || '').trim();
    const phoneRaw = String(req.query.phone || '').trim();

    if (Boolean(reference) === Boolean(phoneRaw)) {
      return res.status(400).json({
        success: false,
        message: 'Enter either a Quick Purchase reference or a mobile number.',
      });
    }

    if (reference) {
      if (!/^[A-Za-z0-9_-]{8,150}$/.test(reference)) {
        return res.status(400).json({
          success: false,
          message: 'Enter a valid AMG Quick Purchase reference.',
        });
      }
      const row = await findQuickPurchaseByReference(reference);
      if (!row) {
        return res.status(404).json({
          success: false,
          message: 'No paid Quick Purchase order was found for that reference.',
        });
      }
      const orders = await refreshTrackingRows([row], 1);
      return res.json({ success: true, lookupType: 'reference', count: 1, orders });
    }

    const phone = normalizePhone(phoneRaw);
    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid Ghana mobile number, such as 0241234567.',
      });
    }

    const result = await query(
      `SELECT reference, user_id, phone, amount, service, bundle, network,
              status, payment_status, delivery_status, created_at, updated_at,
              delivered_at, paystack_refund_status
       FROM pending_payments
       WHERE phone = $1
         AND service IN ('data', 'checker')
         AND payment_status = 'paid'
       ORDER BY created_at DESC`,
      [phone]
    );
    const orders = await refreshTrackingRows(result.rows, 3);
    return res.json({ success: true, lookupType: 'phone', count: orders.length, orders });
  } catch (error) {
    console.error('Public Quick Purchase tracking:', error.message);
    return res.status(500).json({
      success: false,
      message: 'AMG could not retrieve those Quick Purchase orders right now. Please try again.',
    });
  }
});

/* Signed-in history is always scoped to the authenticated AMG account. */
router.get('/track/account', authRequired, async (req, res) => {
  try {
    const reference = String(req.query.reference || '').trim();
    if (reference && !/^[A-Za-z0-9_-]{8,150}$/.test(reference)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid AMG Quick Purchase reference.',
      });
    }

    const values = [req.user.id];
    let referenceClause = '';
    if (reference) {
      values.push(reference);
      referenceClause = 'AND reference = $2';
    }

    const result = await query(
      `SELECT reference, user_id, phone, amount, service, bundle, network,
              status, payment_status, delivery_status, created_at, updated_at,
              delivered_at, paystack_refund_status
       FROM pending_payments
       WHERE user_id = $1
         AND service IN ('data', 'checker')
         AND payment_status = 'paid'
         ${referenceClause}
       ORDER BY created_at DESC`,
      values
    );

    if (reference && !result.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'That Quick Purchase order is not available in this AMG account.',
      });
    }

    const orders = await refreshTrackingRows(result.rows, 3);
    return res.json({ success: true, lookupType: 'account', count: orders.length, orders });
  } catch (error) {
    console.error('Account Quick Purchase tracking:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Your Quick Purchase orders could not be retrieved right now. Please try again.',
    });
  }
});

// VERIFICATION ROUTES
// --------------------------------------------------

router.get('/verify/:reference', handleVerify);
router.get('/verify', handleVerify);
router.post('/verify', handleVerify);

export default router;