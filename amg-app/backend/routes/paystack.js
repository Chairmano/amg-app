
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

// --------------------------------------------------
// GENERAL HELPERS
// --------------------------------------------------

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
    return parsed && typeof parsed === 'object' ? parsed : {};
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

  return Number.isFinite(capacity) && capacity > 0
    ? capacity
    : null;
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

function paymentResponse(reference, paymentStatus, deliveryStatus, message) {
  return {
    success: true,
    reference,
    paymentStatus,
    deliveryStatus,
    message,
  };
}

function receiptDetails(row, deliveryStatus, providerData = {}) {
  const bundle = getBundleObject(row.bundle);

  return {
    receipt: {
      reference: row.reference,
      service: String(row.service || '').toLowerCase(),
      product: bundle.bundleName || (
        row.service === 'checker'
          ? `${bundle.checkerType || 'Result'} Checker`
          : 'Data Bundle'
      ),
      phone: row.phone || null,
      email: row.email || null,
      network: bundle.network || row.network || null,
      capacity: bundle.capacity || null,
      checkerType: bundle.checkerType || null,
      amount: Number(row.amount || 0),
      currency: 'GHS',
      paymentStatus: 'paid',
      deliveryStatus,
      date: row.verified_at || row.created_at || null,
      serialNumber: providerData.serialNumber || null,
      pin: providerData.pin || null,
    },
  };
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
// PUBLIC DATAMART CATALOGUE PROXY
// --------------------------------------------------

router.get('/data-packages', async (req, res) => {
  try {
    const network = String(req.query.network || '').trim().toUpperCase();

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

    if (!result.ok || result.body?.status !== 'success') {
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

    if (Array.isArray(rawData)) {
      safeData = rawData.map(safePackage);
    } else if (rawData && typeof rawData === 'object') {
      safeData = {};

      for (const [networkName, packages] of Object.entries(rawData)) {
        if (Array.isArray(packages)) {
          safeData[networkName] = packages.map(safePackage);
        }
      }
    } else {
      safeData = {};
    }

    return res.json({
      status: 'success',
      success: true,
      pricingTier: result.body.pricingTier || '',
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

    if (!result.ok || result.body?.status !== 'success') {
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

    return res.json({
      status: 'success',
      success: true,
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
    const error = new Error('This product is currently unavailable from the provider.');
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
    const error = new Error('AMG pricing is incomplete for this product.');
    error.statusCode = 503;
    throw error;
  }

  if (sellingPrice < providerPrice) {
    const error = new Error('This product is temporarily unavailable while its price is reviewed.');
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
    const error = new Error('This data bundle has not been configured in AMG pricing.');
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
    const error = new Error(`${checkerType} has not been configured in AMG pricing.`);
    error.statusCode = 400;
    throw error;
  }

  return validateAMGPrice(result.rows[0]);
}

router.get('/prices', async (req, res) => {
  try {
    const service = String(req.query.service || '').trim().toLowerCase();

    if (service === 'data') {
      const network = String(req.query.network || '').trim().toUpperCase();

      if (!ALLOWED_NETWORKS.includes(network)) {
        return res.status(400).json({
          success: false,
          message: 'Select a supported network.',
        });
      }

      const result = await query(
        `SELECT id, bundle_name, network, capacity, quick_price
         FROM service_prices
         WHERE LOWER(service) = 'data'
           AND UPPER(network) = $1
           AND is_active = true
           AND provider_available = true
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
        `SELECT id, bundle_name, checker_type, quick_price
         FROM service_prices
         WHERE LOWER(service) = 'checker'
           AND is_active = true
           AND provider_available = true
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
      message: error.message || 'Could not load AMG prices.',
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

  if (!result.ok || result.body?.status !== 'success') {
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
    const error = new Error(`${checkerType} result checker is currently out of stock.`);
    error.statusCode = 400;
    throw error;
  }

  return product;
}

// --------------------------------------------------
// DATAMART DATA PURCHASE
// --------------------------------------------------

async function purchaseData({ phone, network, capacity, reference }) {
  const result = await dataMartRequest('/api/developer/purchase', {
    method: 'POST',
    headers: {
      'X-Idempotency-Key': reference,
    },
    body: JSON.stringify({
      phoneNumber: phone,
      network,
      capacity: String(capacity),
      gateway: 'wallet',
      ref: reference,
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

  const orderStatus = String(
    result.body?.data?.orderStatus || ''
  ).toLowerCase();

  if (orderStatus !== 'completed') {
    const error = new Error('DataMart has not confirmed completed delivery.');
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
// INITIALIZE GUEST PAYSTACK PAYMENT
// --------------------------------------------------

router.post('/init', async (req, res) => {
  try {
    const {
      email,
      phone,
      service,
      purpose,
      bundle,
      network,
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

    const suppliedEmail = String(email || '').trim().toLowerCase();
    const guestEmail = String(process.env.PAYSTACK_GUEST_EMAIL || '')
      .trim()
      .toLowerCase();

    const userEmail =
      suppliedEmail && isValidEmail(suppliedEmail)
        ? suppliedEmail
        : guestEmail;

    if (!userEmail || !isValidEmail(userEmail)) {
      return res.status(500).json({
        success: false,
        message: 'Guest payment email is not configured.',
      });
    }

    const bundleData = getBundleObject(bundle);
    const userId = req.user?.id || null;

    let product;
    let canonicalService;
    let normNetwork = null;
    let capacity = null;
    let checkerType = null;

    if (normService === 'data') {
      normNetwork = String(network || '').trim().toUpperCase();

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
    const expectedProfit = product.profit;

    if (toPesewas(sellingPrice) <= 0) {
      return res.status(503).json({
        success: false,
        message: 'AMG selling price is not configured correctly.',
      });
    }

    const reference = `AMG-${crypto.randomUUID()}`;

    const savedBundle = {
      productId: product.id,
      bundleName: product.bundle_name,
      network: normNetwork,
      capacity,
      checkerType,
      customerPrice: sellingPrice,
      providerCost,
    };

    const callbackUrl =
      `${FRONTEND_URL}/verify.html?ref=${encodeURIComponent(reference)}`;

    await query(
      `INSERT INTO pending_payments
        (
          reference, user_id, email, phone, amount,
          service, bundle, status, network,
          provider_cost, profit, payment_status, delivery_status
        )
       VALUES
        ($1, $2, $3, $4, $5, $6, $7, 'pending',
         $8, $9, $10, 'pending', 'pending')`,
      [
        reference,
        userId,
        userEmail,
        recipientPhone,
        sellingPrice,
        canonicalService,
        JSON.stringify(savedBundle),
        normNetwork,
        providerCost,
        expectedProfit,
      ]
    );

    try {
      const initialized = await paystackInit({
        email: userEmail,
        amountGHS: sellingPrice,
        reference,
        callback_url: callbackUrl,
        metadata: {
          userId,
          phone: recipientPhone,
          service: canonicalService,
          network: normNetwork,
          checkerType,
          productId: product.id,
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
      message: error.message || 'Could not start payment.',
    });
  }
});

// --------------------------------------------------
// RECORD VERIFIED QUICK PURCHASE IN ADMIN LEDGER
// --------------------------------------------------

// A paid purchase is a financial transaction even when
// DataMart delivery has not yet completed.
//
// This function is called inside the same database transaction
// that claims the paid order. The pending_payments row is locked,
// preventing simultaneous verification requests from duplicating it.

async function recordPaidPurchase(client, row) {
  const service = String(row.service || '').toLowerCase();
  const bundle = getBundleObject(row.bundle);

  const title = service === 'data'
    ? 'Quick Purchase - Data Bundle'
    : 'Quick Purchase - Result Checker';

  const productName =
    bundle.bundleName ||
    (service === 'checker'
      ? `${bundle.checkerType || 'Result'} Checker`
      : 'Data Bundle');

  await client.query(
    `INSERT INTO transactions
      (
        id, user_id, type, title, subtitle,
        reference, amount, status, provider_cost, profit, created_at
      )
     SELECT
        $1, $2, $3, $4, $5, $6, $7,
        'success', $8, $9, COALESCE($10, NOW())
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
      Number(row.provider_cost || 0),
      Number(row.profit || 0),
      row.verified_at || row.created_at || null,
    ]
  );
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
      return { alreadyDelivered: true, row };
    }

    if (row.payment_status !== 'paid') {
      throw new Error('Cannot mark delivery complete before payment is confirmed.');
    }

    if (row.status !== 'processing') {
      throw new Error(`Unexpected payment state: ${row.status}`);
    }

    const previousBundle = getBundleObject(row.bundle);
    const providerData = providerResult?.data || {};

    const savedBundle = {
      ...previousBundle,
      provider: providerResult,
    };

    const providerReference =
      providerData.orderReference ||
      providerData.reference ||
      providerData.transactionReference ||
      null;

    await client.query(
      `UPDATE pending_payments
       SET status = 'delivered',
           payment_status = 'paid',
           delivery_status = 'delivered',
           bundle = $2,
           provider_reference = $3,
           provider_response = $4,
           provider_error = NULL,
           delivered_at = NOW(),
           updated_at = NOW()
       WHERE reference = $1`,
      [
        reference,
        JSON.stringify(savedBundle),
        providerReference,
        JSON.stringify(providerResult),
      ]
    );

    // Safety net for older paid orders that may not yet have
    // a corresponding transaction record.
    await recordPaidPurchase(client, {
      ...row,
      bundle: savedBundle,
    });

    return { delivered: true, row };
  });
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
    const service = String(pending.service || '').toLowerCase();
    let bundle = getBundleObject(pending.bundle);

    // ----------------------------------------------
    // ALREADY PAID: REPAIR LEDGER IF NECESSARY
    // ----------------------------------------------

    if (pending.payment_status === 'paid') {
      await withTransaction(async client => {
        const locked = await client.query(
          `SELECT *
           FROM pending_payments
           WHERE reference = $1
           FOR UPDATE`,
          [reference]
        );

        if (locked.rows.length) {
          await recordPaidPurchase(client, locked.rows[0]);
        }
      });

      const refreshed = await query(
        `SELECT *
         FROM pending_payments
         WHERE reference = $1
         LIMIT 1`,
        [reference]
      );

      if (refreshed.rows.length) {
        pending = refreshed.rows[0];
        bundle = getBundleObject(pending.bundle);
      }
    }

    // ----------------------------------------------
    // ALREADY DELIVERED
    // ----------------------------------------------

    if (pending.status === 'delivered' || pending.status === 'done') {
      const providerData = bundle.provider?.data || {};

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

    // ----------------------------------------------
    // PROCESSING
    // ----------------------------------------------

    if (pending.status === 'processing') {
      return res.json({
        ...paymentResponse(
          reference,
          'paid',
          'processing',
          'Payment confirmed. Your order is being processed.'
        ),
        amount: Number(pending.amount),
        service,
        ...receiptDetails(pending, 'processing'),
      });
    }

    // ----------------------------------------------
    // UNCERTAIN OR FAILED DELIVERY
    // ----------------------------------------------

    if (pending.status === 'delivery_unknown') {
      return res.json({
        ...paymentResponse(
          reference,
          'paid',
          'processing',
          'Payment is confirmed, but delivery needs reconciliation. Please contact AMG support with your reference.'
        ),
        amount: Number(pending.amount),
        service,
        ...receiptDetails(pending, 'processing'),
      });
    }

    if (pending.status === 'delivery_failed') {
      return res.json({
        ...paymentResponse(
          reference,
          'paid',
          'failed',
          'Payment was received, but the provider rejected the order. Please contact AMG support with your reference.'
        ),
        amount: Number(pending.amount),
        service,
        ...receiptDetails(pending, 'failed'),
      });
    }

    if (pending.status === 'init_failed') {
      return res.status(400).json({
        success: false,
        paymentStatus: 'failed',
        message: 'This payment session could not be initialized.',
      });
    }

    if (pending.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: 'This payment is not available for verification.',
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

        if (row.status === 'done') {
          return { alreadyDone: true };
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
          [paidAmount, row.user_id]
        );

        if (!updated.rows.length) {
          throw new Error('Wallet user not found.');
        }

        await client.query(
          `INSERT INTO transactions
            (id, user_id, type, amount, status, reference, created_at)
           VALUES ($1, $2, 'deposit', $3, 'success', $4, NOW())`,
          [
            crypto.randomUUID(),
            row.user_id,
            paidAmount,
            reference,
          ]
        );

        await client.query(
          `UPDATE pending_payments
           SET status = 'done',
               payment_status = 'paid',
               delivery_status = 'not_applicable',
               verified_at = NOW(),
               updated_at = NOW()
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

      if (row.status === 'delivered' || row.status === 'done') {
        await recordPaidPurchase(client, row);
        return { alreadyDelivered: true, row };
      }

      if (row.payment_status === 'paid') {
        await recordPaidPurchase(client, row);

        if (row.status === 'processing') {
          return { processing: true, row };
        }

        if (
          row.status === 'delivery_failed' ||
          row.status === 'delivery_unknown'
        ) {
          return { needsReconciliation: true, row };
        }

        throw new Error(`Unexpected paid payment state: ${row.status}`);
      }

      if (row.status !== 'pending') {
        throw new Error(`Cannot process payment in state ${row.status}.`);
      }

      // Record the verified payment before contacting DataMart.
      // The ledger entry and paid status commit together.
      await client.query(
        `UPDATE pending_payments
         SET status = 'processing',
             payment_status = 'paid',
             delivery_status = 'processing',
             verified_at = COALESCE(verified_at, NOW()),
             updated_at = NOW()
         WHERE reference = $1`,
        [reference]
      );

      const paidRow = {
        ...row,
        status: 'processing',
        payment_status: 'paid',
        delivery_status: 'processing',
        verified_at: row.verified_at || new Date(),
      };

      await recordPaidPurchase(client, paidRow);

      return { claimed: true, row: paidRow };
    });

    // ----------------------------------------------
    // ALREADY DELIVERED DURING CLAIM
    // ----------------------------------------------

    if (claim.alreadyDelivered) {
      const deliveredBundle = getBundleObject(claim.row.bundle);
      const deliveredProviderData = deliveredBundle.provider?.data || {};

      return res.json({
        success: true,
        reference,
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        alreadyVerified: true,
        message: 'Your order has already been delivered.',
        amount: Number(claim.row.amount),
        service: String(claim.row.service || '').toLowerCase(),
        serialNumber: deliveredProviderData.serialNumber || null,
        pin: deliveredProviderData.pin || null,
        ...receiptDetails(claim.row, 'delivered', deliveredProviderData),
      });
    }

    if (claim.processing) {
      return res.json({
        ...paymentResponse(
          reference,
          'paid',
          'processing',
          'Your order is already being processed.'
        ),
        amount: Number(claim.row.amount),
        service,
        ...receiptDetails(claim.row, 'processing'),
      });
    }

    if (claim.needsReconciliation) {
      return res.json({
        ...paymentResponse(
          reference,
          'paid',
          'processing',
          'Your order needs provider reconciliation before another purchase attempt.'
        ),
        amount: Number(claim.row.amount),
        service,
        ...receiptDetails(claim.row, 'processing'),
      });
    }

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

        if (!ALLOWED_NETWORKS.includes(network) || !capacity) {
          throw new Error('Saved data bundle details are invalid.');
        }

        providerResult = await purchaseData({
          phone: normalizePhone(pending.phone),
          network,
          capacity,
          reference,
        });
      } else if (service === 'checker') {
        const checkerType = getCheckerType(bundle);

        if (!checkerType) {
          throw new Error('Saved result-checker type is invalid.');
        }

        providerResult = await purchaseChecker({
          phone: normalizePhone(pending.phone),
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
        statusCode: providerError.statusCode,
      });

      const uncertain =
        providerError.uncertain ||
        !providerError.statusCode ||
        providerError.statusCode >= 500 ||
        providerError.statusCode === 409;

      const nextStatus = uncertain
        ? 'delivery_unknown'
        : 'delivery_failed';

      await query(
        `UPDATE pending_payments
         SET status = $2,
             payment_status = 'paid',
             delivery_status = $3,
             provider_error = $4,
             provider_response = $5,
             updated_at = NOW()
         WHERE reference = $1
           AND status = 'processing'`,
        [
          reference,
          nextStatus,
          uncertain ? 'processing' : 'failed',
          providerError.message,
          providerError.providerBody
            ? JSON.stringify(providerError.providerBody)
            : null,
        ]
      );

      const latest = await query(
        `SELECT *
         FROM pending_payments
         WHERE reference = $1`,
        [reference]
      );

      const failedRow = latest.rows[0] || pending;

      return res.status(200).json({
        success: true,
        paymentStatus: 'paid',
        deliveryStatus: uncertain ? 'processing' : 'failed',
        message: uncertain
          ? 'Your payment is confirmed, but the delivery response is uncertain. Please contact AMG support with your reference.'
          : providerError.message,
        reference,
        amount: Number(failedRow.amount),
        service,
        ...receiptDetails(
          failedRow,
          uncertain ? 'processing' : 'failed'
        ),
      });
    }

    // ----------------------------------------------
    // SAVE CONFIRMED DELIVERY
    // ----------------------------------------------

    const saved = await saveDeliveredOrder(reference, providerResult);
    const providerData = providerResult?.data || {};

    const latest = await query(
      `SELECT *
       FROM pending_payments
       WHERE reference = $1`,
      [reference]
    );

    const deliveredRow = latest.rows[0] || pending;

    return res.json({
      success: true,
      paymentStatus: 'paid',
      deliveryStatus: 'delivered',
      alreadyVerified: Boolean(saved.alreadyDelivered),
      message: 'Payment confirmed and your order was completed successfully.',
      reference,
      amount: paidAmount,
      service,
      serialNumber: providerData.serialNumber || null,
      pin: providerData.pin || null,
      order: {
        orderReference:
          providerData.orderReference ||
          providerData.reference ||
          providerData.transactionReference ||
          reference,
        orderStatus: providerData.orderStatus || 'completed',
        network: providerData.network || bundle.network || null,
        capacity: providerData.capacity || bundle.capacity || null,
        checkerType: providerData.checkerType || bundle.checkerType || null,
        serialNumber: providerData.serialNumber || null,
        pin: providerData.pin || null,
      },
      ...receiptDetails(deliveredRow, 'delivered', providerData),
    });
  } catch (error) {
    console.error('Paystack verify error:', error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message ||
        'Could not verify or process this payment. Please contact support if you were charged.',
    });
  }
}

// --------------------------------------------------
// VERIFICATION ROUTES
// --------------------------------------------------

router.get('/verify/:reference', handleVerify);
router.get('/verify', handleVerify);
router.post('/verify', handleVerify);

export default router;
