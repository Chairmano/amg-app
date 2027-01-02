
// backend/routes/transactions.js
// Transaction history + secure wallet purchases through DataMart.
// Includes automatic AMG business finance ledger posting
// for successfully completed wallet purchases.

import express from 'express';
import crypto from 'node:crypto';
import { authRequired } from '../lib/auth.js';
import { query, withTransaction } from '../lib/db.js';
import {
  recordBusinessPurchaseLedger,
  recordPendingProviderCost,
} from '../lib/business-ledger.js';
import { extractActualProviderCost } from '../lib/provider-cost.js';
import { resolveWalletDataNetwork } from '../lib/financial-safety.js';
import { isMtnVerificationEnabled, verifyMtnDataOrder } from '../lib/datamart-verification.js';
import { getDataMartOrderReference } from '../lib/datamart-order-reference.js';
import { extractDataMartOrderStatus, isDataMartOrderComplete, isDataMartOrderFailed, dataMartOrderStatusPath } from '../lib/datamart-order-status.js';
import { buildOrderTimeline } from '../lib/order-timeline.js';
import { sendPushToAdmins, sendPushToUser } from '../lib/push.js';

const router = express.Router();

// Agent-only wallet purchasing and agent catalogue access.
// The role is read from the database; browser-supplied role fields are ignored.
async function agentRequired(req, res, next) {
  try {
    const result = await query(
      'SELECT role, blocked FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!result.rows.length) {
      return res.status(401).json({ success: false, message: 'Account not found.' });
    }
    if (result.rows[0].blocked) {
      return res.status(403).json({ success: false, message: 'This account is blocked.' });
    }
    if (result.rows[0].role !== 'agent') {
      return res.status(403).json({
        success: false,
        message: 'AMG agent pricing and wallet purchases are available to approved agents only.'
      });
    }
    return next();
  } catch (error) {
    console.error('Agent access check failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not verify agent access.' });
  }
}

const DATAMART_BASE = (
  process.env.DATAMART_BASE || 'https://api.datamartgh.shop'
).replace(/\/+$/, '');

const NETWORKS = {
  MTN: 'YELLO',
  YELLO: 'YELLO',
  TELECEL: 'TELECEL',
  AT: 'AT_PREMIUM',
  AT_PREMIUM: 'AT_PREMIUM',
};

function normalizePhone(raw) {
  let p = String(raw || '').trim().replace(/[\s-]/g, '');

  if (p.startsWith('+233')) p = `0${p.slice(4)}`;
  else if (p.startsWith('233')) p = `0${p.slice(3)}`;

  return /^0\d{9}$/.test(p) ? p : null;
}

function money(value) {
  const n = Number(value);

  return Number.isFinite(n)
    ? Math.round((n + Number.EPSILON) * 100) / 100
    : null;
}

function customerSafePurchaseError(error, fallback) {
  const message = String(error?.message || '').trim();
  if (/data[\s-]?mart|supplier|provider/i.test(message)) return fallback;
  return message || fallback;
}

function getObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }

  return {};
}

function getProviderOrderReference(providerResult, amgReference = null, fallbackReference = null) {
  return getDataMartOrderReference(providerResult, amgReference, fallbackReference);
}

function datamartHeaders(extra = {}) {
  const key = process.env.DATAMART_API_KEY;

  if (!key) {
    throw new Error('DataMart API key is not configured.');
  }

  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': key,
    ...extra,
  };

  if (process.env.DATAMART_API_SECRET) {
    headers['X-API-Secret'] = process.env.DATAMART_API_SECRET;
  }

  return headers;
}

// Network failures and timeouts are uncertain.
// A provider may have accepted an order before the connection failed.
async function datamartRequest(path, options = {}) {
  const headers = datamartHeaders(options.headers || {});

  let response;

  try {
    response = await fetch(`${DATAMART_BASE}${path}`, {
      ...options,
      headers,
      signal: AbortSignal.timeout(25000),
    });
  } catch (error) {
    const uncertain = new Error(
      'DataMart connection failed or timed out. Delivery cannot be confirmed.'
    );

    uncertain.uncertain = true;
    uncertain.originalError = error;

    throw uncertain;
  }

  const responseText = await response.text();

  let body = {};

  try {
    body = responseText ? JSON.parse(responseText) : {};
  } catch {
    body = {
      message: 'DataMart returned an unreadable response.',
      rawResponse: responseText.slice(0, 1000),
    };
  }

  return {
    ok: response.ok,
    statusCode: response.status,
    body,
  };
}

function providerError(result, fallback, purchaseRequest = false) {
  const error = new Error(
    result.body?.message ||
    result.body?.error ||
    fallback
  );

  error.statusCode = result.statusCode;
  error.providerBody = result.body;
  error.isProviderError = true;

  error.uncertain =
    !result.statusCode ||
    result.statusCode >= 500 ||
    [408, 409, 429].includes(result.statusCode) ||
    (purchaseRequest && result.ok);

  return error;
}

function isOutOfStockRejection(error) {
  const status = Number(error?.statusCode || 0);
  if (![400, 404, 422].includes(status)) return false;
  const details = [
    error?.message || '',
    JSON.stringify(error?.providerBody || {}),
  ].join(' ').toLowerCase();
  return /out[\s_-]*of[\s_-]*stock|no[\s_-]*(?:available[\s_-]+)?stock|insufficient[\s_-]+(?:stock|inventory)|inventory[\s_-]+(?:unavailable|exhausted)|sold[\s_-]*out|(?:bundle|product)[\s_-]+(?:is[\s_-]+)?unavailable/.test(details);
}

async function markProductUnavailable(productId, reference) {
  if (!productId) return;
  try {
    await query(
      'UPDATE service_prices SET provider_available = false, updated_at = NOW() WHERE id = $1',
      [productId]
    );
    console.warn('AMG product marked unavailable after a confirmed stock rejection.', { reference, productId });
  } catch (error) {
    console.error('Could not update product availability after stock rejection.', {
      reference,
      message: error.message,
    });
  }
}

// --------------------------------------------------
// CHECKER STOCK
// This runs BEFORE wallet deduction.
// --------------------------------------------------

async function checkCheckerStock(checkerType) {
  const result = await datamartRequest('/api/checkers/products', {
    method: 'GET',
  });

  if (!result.ok || result.body?.status !== 'success') {
    throw providerError(
      result,
      'Could not check checker availability.'
    );
  }

  const raw = result.body?.data;

  const products = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.products)
      ? raw.products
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
      `${checkerType} checker is currently out of stock.`
    );

    error.statusCode = 400;

    throw error;
  }
}

// --------------------------------------------------
// DATAMART DATA PURCHASE
// --------------------------------------------------

async function purchaseData({
  phone,
  network,
  capacity,
  providerReference,
}) {
  const result = await datamartRequest(
    '/api/developer/purchase',
    {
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
    }
  );

  if (!result.ok || result.body?.status !== 'success') {
    throw providerError(
      result,
      'DataMart did not confirm the data purchase.',
      true
    );
  }

  return result.body;
}

// --------------------------------------------------
// DATAMART CHECKER PURCHASE
// --------------------------------------------------

async function purchaseChecker({
  phone,
  checkerType,
  reference,
}) {
  // Never automatically retry an uncertain checker request.
  const result = await datamartRequest(
    '/api/checkers/purchase',
    {
      method: 'POST',
      body: JSON.stringify({
        checkerType,
        phoneNumber: phone,
        ref: reference,
        skipSms: true,
      }),
    }
  );

  if (!result.ok || result.body?.status !== 'success') {
    throw providerError(
      result,
      'DataMart did not confirm the checker purchase.',
      true
    );
  }

  const card = result.body?.data;

  if (!card?.serialNumber || !card?.pin) {
    const error = new Error(
      'The checker request may have been accepted, but card details were not returned.'
    );

    error.uncertain = true;
    error.providerBody = result.body;

    throw error;
  }

  return result.body;
}

// --------------------------------------------------
// TRANSACTION HISTORY
// --------------------------------------------------

router.get('/me', authRequired, async (req, res) => {
  try {
    const page = Math.max(
      1,
      parseInt(req.query.page || '1', 10) || 1
    );

    const limit = Math.min(
      50,
      Math.max(1, parseInt(req.query.limit || '20', 10) || 20)
    );

    const offset = (page - 1) * limit;

    const [result, summaryResult] = await Promise.all([
      query(
        `SELECT id, user_id, type, title, subtitle, reference,
                amount, status, created_at
         FROM transactions
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [req.user.id, limit, offset]
      ),

      query(
        `SELECT
           COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS total_in,
           COALESCE(SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END), 0) AS total_out,
           COUNT(*) AS total_count
         FROM transactions
         WHERE user_id = $1`,
        [req.user.id]
      ),
    ]);

    const transactions = result.rows.map(row => ({
      id: row.id,
      userId: row.user_id,
      type: row.type,
      title: row.title || '',
      subtitle: row.subtitle || '',
      reference: row.reference,
      amount: Number(row.amount || 0),
      status: row.status,
      createdAt: row.created_at,
      created_at: row.created_at,
      phone: String(row.subtitle || '').replace(/^To\s+/i, ''),
      service: row.type,

      date: row.created_at
        ? new Date(row.created_at).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
          })
        : '',

      time: row.created_at
        ? new Date(row.created_at).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '',
    }));

    const summary = summaryResult.rows[0];
    const totalCount = Number(summary.total_count || 0);

    return res.json({
      success: true,
      transactions,
      count: transactions.length,
      page,
      limit,
      totalCount,
      totalPages: Math.ceil(totalCount / limit),

      summary: {
        totalIn: Number(summary.total_in || 0),
        totalOut: Number(summary.total_out || 0),
        count: totalCount,
      },
    });

  } catch (error) {
    console.error('Transactions history error:', error);

    return res.status(500).json({
      success: false,
      error: 'Failed to load transactions.',
    });
  }
});

// --------------------------------------------------
// PURCHASE-ONLY HISTORY
// GET /api/transactions/orders/me
// This is separate from full wallet transaction history.
// --------------------------------------------------

router.get('/orders/me', authRequired, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit || '20', 10) || 20));
    const offset = (page - 1) * limit;
    const purchaseTypes = [
      'data', 'data_bundle', 'wallet_data', 'yello', 'mtn',
      'telecel', 'at', 'at_premium', 'airteltigo', 'checker'
    ];

    const [result, countResult] = await Promise.all([
      query(
        `SELECT id, user_id, type, title, subtitle, reference,
                amount, status, created_at, processing_at, delivered_at
         FROM transactions
         WHERE user_id = $1
           AND LOWER(COALESCE(type, '')) = ANY($2::text[])
           AND COALESCE(amount, 0) < 0
         ORDER BY created_at DESC
         LIMIT $3 OFFSET $4`,
        [req.user.id, purchaseTypes, limit, offset]
      ),
      query(
        `SELECT COUNT(*)::int AS total
         FROM transactions
         WHERE user_id = $1
           AND LOWER(COALESCE(type, '')) = ANY($2::text[])
           AND COALESCE(amount, 0) < 0`,
        [req.user.id, purchaseTypes]
      )
    ]);

    const totalCount = Number(countResult.rows[0]?.total || 0);
    const orders = result.rows.map(row => ({
      id: row.id,
      type: row.type,
      title: row.title || '',
      product: row.title || row.type || 'Service purchase',
      subtitle: row.subtitle || '',
      phone: String(row.subtitle || '').replace(/^To\s*/i, ''),
      reference: row.reference || '',
      amount: Math.abs(Number(row.amount || 0)),
      status: row.status || 'pending',
      deliveryStatus: ['success', 'successful', 'completed', 'complete', 'delivered', 'done'].includes(String(row.status || '').toLowerCase()) ? 'delivered'
        : String(row.status || '').toLowerCase() === 'refunded' ? 'refunded'
        : ['failed', 'failure', 'cancelled', 'canceled'].includes(String(row.status || '').toLowerCase()) ? String(row.status).toLowerCase() : 'processing',
      ...buildOrderTimeline(row),
      createdAt: row.created_at,
      created_at: row.created_at
    }));

    return res.json({
      success: true, orders, count: orders.length, page, limit,
      totalCount, totalPages: Math.ceil(totalCount / limit)
    });
  } catch (error) {
    console.error('Purchase-only order history error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Your orders could not be loaded right now. Please try again.'
    });
  }
});

// --------------------------------------------------
// AGENT RESELLING PRICES
// AMG owns the wholesale agent_price. Each agent may set a
// separate resale price for their own customer-facing quotes.
// --------------------------------------------------

// --------------------------------------------------
// SAFE DATAMART DELIVERY ESTIMATE
// The provider tracker is account-wide. Never return its global order
// counts, batch details, masked customer lists, or raw API response.
// Only extract a generic estimated-delivery statement for this user.
// --------------------------------------------------
router.get('/delivery-tracker/estimate', authRequired, async (req, res) => {
  const apiKey = String(
    process.env.DATAMART_TRACKER_API_KEY || process.env.DATAMART_API_KEY || ''
  ).trim();

  if (!apiKey) {
    return res.json({
      success: true,
      estimate: null,
      message: 'A live delivery estimate is not available right now.'
    });
  }

  try {
    const headers = {
      Accept: 'application/json',
      'X-API-Key': apiKey,
    };
    const apiSecret = String(process.env.DATAMART_TRACKER_API_SECRET || '').trim();
    if (apiSecret) headers['X-API-Secret'] = apiSecret;

    const response = await fetch(`${DATAMART_BASE}/delivery-tracker`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(9000),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !(body?.status === 'success' || body?.success === true)) {
      return res.json({
        success: true,
        estimate: null,
        message: 'A live delivery estimate is not available right now.'
      });
    }

    const data = body?.data && typeof body.data === 'object' ? body.data : body;
    const providerMessage = String(data?.message || body?.message || '');
    const match = providerMessage.match(/estimated\s+delivery\s*:\s*([^.!?\r\n]{1,60})/i);
    const estimate = match
      ? 'Estimated delivery: ' + match[1].trim()
      : null;

    return res.json({
      success: true,
      estimate,
      checkedAt: new Date().toISOString(),
      message: estimate
        ? 'This is a general provider estimate, not a guaranteed delivery time.'
        : 'A live delivery estimate is not available right now.'
    });
  } catch {
    // Keep provider keys and provider error details out of customer responses.
    return res.json({
      success: true,
      estimate: null,
      message: 'A live delivery estimate is not available right now.'
    });
  }
});

router.get('/resale-prices', authRequired, agentRequired, async (req, res) => {
  try {
    const result = await query(
      `SELECT
         p.id, p.service, p.bundle_name, p.network, p.capacity,
         p.checker_type, p.provider_price,
         p.agent_price AS agent_cost,
         COALESCE(r.resale_price, p.agent_price) AS resale_price,
         r.resale_price AS custom_resale_price,
         r.updated_at AS resale_updated_at
       FROM service_prices p
       LEFT JOIN agent_resale_prices r
         ON r.product_id = p.id AND r.agent_id = $1
       WHERE p.is_active = true
         AND p.provider_available = true
         AND p.provider_price IS NOT NULL
         AND p.provider_price >= 0
         AND p.agent_price > 0
         AND p.agent_price >= p.provider_price
       ORDER BY p.service, p.network, p.capacity, p.bundle_name`,
      [req.user.id]
    );

    return res.json({
      success: true,
      prices: result.rows.map(row => ({
        id: row.id,
        service: row.service,
        name: row.bundle_name,
        network: row.network,
        capacity: row.capacity === null ? null : Number(row.capacity),
        checkerType: row.checker_type,
        providerCost: Number(row.provider_price),
        agentCost: Number(row.agent_cost),
        resalePrice: Number(row.resale_price),
        customResalePrice: row.custom_resale_price === null
          ? null : Number(row.custom_resale_price),
        updatedAt: row.resale_updated_at
      }))
    });
  } catch (error) {
    console.error('Agent resale price list failed:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not load your resale prices.'
    });
  }
});

router.put('/resale-prices/:id', authRequired, agentRequired, async (req, res) => {
  try {
    const resalePrice = money(req.body?.resalePrice);
    if (resalePrice === null || resalePrice <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid resale price greater than zero.'
      });
    }

    const productResult = await query(
      `SELECT id, agent_price, provider_price, is_active, provider_available
       FROM service_prices
       WHERE id = $1
       LIMIT 1`,
      [req.params.id]
    );

    if (!productResult.rows.length) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const product = productResult.rows[0];
    const agentCost = money(product.agent_price);
    const providerCost = money(product.provider_price);

    if (
      product.is_active !== true ||
      product.provider_available !== true ||
      agentCost === null ||
      providerCost === null ||
      agentCost <= 0 ||
      agentCost < providerCost
    ) {
      return res.status(409).json({
        success: false,
        message: 'This product is not currently available for agent resale.'
      });
    }

    await query(
      `INSERT INTO agent_resale_prices
         (id, agent_id, product_id, resale_price, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       ON CONFLICT (agent_id, product_id)
       DO UPDATE SET
         resale_price = EXCLUDED.resale_price,
         updated_at = NOW()`,
      ['arp-' + crypto.randomUUID(), req.user.id, product.id, resalePrice]
    );

    return res.json({
      success: true,
      message: 'Your resale price has been saved.',
      agentCost,
      resalePrice,
      potentialMargin: money(resalePrice - agentCost)
    });
  } catch (error) {
    console.error('Agent resale price update failed:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not save your resale price.'
    });
  }
});

router.delete('/resale-prices/:id', authRequired, agentRequired, async (req, res) => {
  try {
    await query(
      'DELETE FROM agent_resale_prices WHERE agent_id = $1 AND product_id = $2',
      [req.user.id, req.params.id]
    );
    return res.json({
      success: true,
      message: 'Custom resale price removed. The AMG agent price is now your default resale price.'
    });
  } catch (error) {
    console.error('Agent resale price reset failed:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Could not reset your resale price.'
    });
  }
});

// --------------------------------------------------
// AGENT PRICES - WALLET ONLY
// --------------------------------------------------

router.get('/prices', authRequired, async (req, res) => {
  try {
    const service = String(req.query.service || '').trim().toLowerCase();
    const isAgent = req.user.role === 'agent';
    const priceLabel = isAgent ? 'agent resale' : 'customer';
    let result;

    if (service === 'data') {
      const network = NETWORKS[String(req.query.network || '').toUpperCase()];
      if (!network) {
        return res.status(400).json({
          success: false,
          message: 'Select a supported network.',
        });
      }

      result = await query(
        `SELECT
           p.id, p.bundle_name, p.network, p.capacity,
           p.agent_price, p.quick_price,
           CASE WHEN $3 = 'agent'
             THEN COALESCE(r.resale_price, p.agent_price)
             ELSE p.quick_price
           END AS display_price
         FROM service_prices p
         LEFT JOIN agent_resale_prices r
           ON r.product_id = p.id AND r.agent_id = $2
         WHERE LOWER(p.service) = 'data'
           AND UPPER(p.network) = $1
           AND p.is_active = true
           AND p.provider_available = true
           AND p.provider_price IS NOT NULL
           AND p.provider_price >= 0
           AND (CASE WHEN $3 = 'agent' THEN p.agent_price ELSE p.quick_price END) > 0
           AND (CASE WHEN $3 = 'agent' THEN p.agent_price ELSE p.quick_price END) >= p.provider_price
         ORDER BY p.capacity ASC`,
        [network, req.user.id, req.user.role]
      );

      return res.json({
        success: true,
        service: 'data',
        network,
        products: result.rows.map(row => ({
          id: row.id,
          name: row.bundle_name,
          bundleName: row.bundle_name,
          capacity: Number(row.capacity),
          price: Number(row.display_price),
          walletPrice: Number(isAgent ? row.agent_price : row.quick_price),
          priceType: priceLabel,
          agentCost: Number(row.agent_price),
          customerPrice: Number(row.quick_price),
          currency: 'GHS',
        })),
      });
    }

    if (service === 'checker') {
      result = await query(
        `SELECT
           p.id, p.bundle_name, p.checker_type,
           p.agent_price, p.quick_price,
           CASE WHEN $2 = 'agent'
             THEN COALESCE(r.resale_price, p.agent_price)
             ELSE p.quick_price
           END AS display_price
         FROM service_prices p
         LEFT JOIN agent_resale_prices r
           ON r.product_id = p.id AND r.agent_id = $1
         WHERE LOWER(p.service) = 'checker'
           AND p.is_active = true
           AND p.provider_available = true
           AND p.provider_price IS NOT NULL
           AND p.provider_price >= 0
           AND (CASE WHEN $2 = 'agent' THEN p.agent_price ELSE p.quick_price END) > 0
           AND (CASE WHEN $2 = 'agent' THEN p.agent_price ELSE p.quick_price END) >= p.provider_price
         ORDER BY p.checker_type ASC`,
        [req.user.id, req.user.role]
      );

      return res.json({
        success: true,
        service: 'checker',
        products: result.rows.map(row => ({
          id: row.id,
          name: row.bundle_name,
          bundleName: row.bundle_name,
          checkerType: row.checker_type,
          price: Number(row.display_price),
          walletPrice: Number(isAgent ? row.agent_price : row.quick_price),
          priceType: priceLabel,
          agentCost: Number(row.agent_price),
          customerPrice: Number(row.quick_price),
          currency: 'GHS',
        })),
      });
    }

    return res.status(400).json({
      success: false,
      message: 'Unsupported pricing service.',
    });
  } catch (error) {
    console.error('Wallet catalogue pricing error:', error);
    return res.status(500).json({
      success: false,
      message: 'Could not load service prices.',
    });
  }
});

/* --------------------------------------------------
   ACCOUNT ORDER TRACKING
   Reads signed-in user's transactions only. Quick Purchase pending-payments
   records are intentionally excluded from this endpoint.
-------------------------------------------------- */
router.get('/track', authRequired, async (req, res) => {
  try {
    const reference = String(req.query.reference || '').trim();
    const phoneRaw = String(req.query.phone || '').trim();
    if (reference && phoneRaw) {
      return res.status(400).json({ success: false, message: 'Search by either recipient number or order reference.' });
    }
    if (reference && !/^[A-Za-z0-9_-]{6,150}$/.test(reference)) {
      return res.status(400).json({ success: false, message: 'Enter a valid AMG order reference.' });
    }
    const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
    if (phoneRaw && !phone) {
      return res.status(400).json({ success: false, message: 'Enter a valid Ghana mobile number, such as 0241234567.' });
    }
    const values = [req.user.id];
    let filter = '';
    if (reference) {
      values.push(reference);
      filter = 'AND reference = $2';
    } else if (phone) {
      values.push(phone.slice(-9));
      filter = "AND RIGHT(regexp_replace(COALESCE(subtitle, ''), '[^0-9]', '', 'g'), 9) = $2";
    }
    const result = await query(
      `SELECT id, type, title, subtitle, reference, amount, status, created_at, processing_at, delivered_at
       FROM transactions
       WHERE user_id = $1
         AND COALESCE(amount, 0) < 0
         AND LOWER(COALESCE(type, '')) NOT IN ('deposit', 'topup', 'top_up', 'wallet', 'withdraw', 'withdrawal')
         ${filter}
       ORDER BY created_at DESC
       LIMIT 100`,
      values
    );
    const orders = result.rows.map(row => {
      const rawStatus = String(row.status || 'pending').toLowerCase();
      const deliveryStatus = ['success', 'successful', 'completed', 'delivered'].includes(rawStatus) ? 'delivered'
        : rawStatus === 'refunded' ? 'refunded'
        : ['failed', 'cancelled'].includes(rawStatus) ? rawStatus : 'processing';
      const serviceKey = String(row.type || '').trim().toLowerCase();
      const serviceNames = {
        data: 'Mobile Data', yello: 'Mobile Data', telecel: 'Mobile Data',
        at: 'Mobile Data', at_premium: 'Mobile Data', wallet_data: 'Mobile Data',
        airtime: 'Airtime', electricity: 'Electricity',
        dstv: 'TV Subscription', gotv: 'TV Subscription', startimes: 'TV Subscription',
        exam: 'Examination PIN', game: 'Game Credits',
      };
      const genericService = serviceKey.replace(/[_-]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
      const serviceLabel = /data.?mart|supplier|provider/i.test(genericService)
        ? 'AMG service'
        : serviceNames[serviceKey] || genericService || 'AMG service';
      const productTitle = String(row.title || '').replace(/\b(data.?mart|supplier|provider)\b/ig, '').trim();
      return {
        id: row.id,
        reference: row.reference || '',
        product: productTitle || serviceLabel,
        service: serviceLabel,
        serviceLabel,
        network: serviceLabel,
        recipient: String(row.subtitle || '').replace(/^To\s*/i, ''),
        amount: Math.abs(Number(row.amount || 0)),
        status: rawStatus,
        deliveryStatus,
        purchaseDate: row.created_at,
        ...buildOrderTimeline(row),
      };
    });
    if (reference && !orders.length) {
      return res.status(404).json({ success: false, message: 'That order was not found in this AMG account.' });
    }
    return res.json({ success: true, scope: 'account', count: orders.length, orders });
  } catch (error) {
    console.error('Account order tracking error:', error.message);
    return res.status(500).json({ success: false, message: 'Your account orders could not be retrieved right now. Please try again.' });
  }
});

// --------------------------------------------------
// WALLET DATA ORDER STATUS RECONCILIATION
// GET /api/transactions/:reference/status
// Checks the existing DataMart order only; never submits a new one.
// --------------------------------------------------

router.get('/:reference/status', authRequired, async (req, res) => {
  const reference = String(req.params.reference || '').trim();

  try {
    const found = await query(
      `SELECT *
       FROM transactions
       WHERE reference = $1 AND user_id = $2
       LIMIT 1`,
      [reference, req.user.id]
    );

    if (!found.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Wallet transaction was not found.',
      });
    }

    const initial = found.rows[0];
    const service = String(initial.type || '').toLowerCase();
    const isWalletDataPurchase = ['data', 'yello', 'telecel', 'at', 'at_premium'].includes(service);

    if (!isWalletDataPurchase) {
      return res.json({
        success: true,
        reference,
        status: initial.status,
        deliveryStatus: initial.status === 'success'
          ? 'delivered'
          : initial.status === 'refunded' ? 'refunded' : 'processing',
        ...buildOrderTimeline(initial),
        message: 'Automatic status refresh is currently available for data purchases.',
      });
    }

    if (initial.status === 'success') {
      return res.json({
        success: true,
        reference,
        status: 'success',
        deliveryStatus: 'delivered',
        ...buildOrderTimeline(initial),
        message: 'Your data purchase was delivered successfully.',
      });
    }

    if (initial.status === 'refunded') {
      return res.json({
        success: true,
        reference,
        status: 'refunded',
        deliveryStatus: 'refunded',
        ...buildOrderTimeline(initial),
        message: 'The purchase amount has been returned to your wallet.',
      });
    }

    if (!['pending', 'processing'].includes(String(initial.status || '').toLowerCase())) {
      return res.json({
        success: true,
        reference,
        status: initial.status,
        deliveryStatus: initial.status,
        ...buildOrderTimeline(initial),
        message: 'This transaction is not awaiting delivery confirmation.',
      });
    }

    // Customer-facing AMG reference identifies the account transaction.
    // Provider status requests must use the separately persisted DataMart ref.
    const storedProviderReference = String(initial.provider_reference || '').trim();
    const recoveredProviderReference = getProviderOrderReference(
      initial.provider_response,
      reference
    );
    const providerReference =
      storedProviderReference && storedProviderReference.toLowerCase() !== reference.toLowerCase()
        ? storedProviderReference
        : recoveredProviderReference;

    if (!providerReference) {
      return res.status(409).json({
        success: false,
        reference,
        status: 'pending',
        deliveryStatus: 'unknown',
        message: 'This older order is missing its DataMart tracking reference. AMG support must reconcile it before its provider status can be refreshed.',
      });
    }

    const statusResult = await datamartRequest(
      dataMartOrderStatusPath(providerReference),
      { method: 'GET' }
    );

    if (!statusResult.ok || statusResult.body?.status !== 'success') {
      const error = new Error(
        statusResult.body?.message || statusResult.body?.error ||
        'Could not retrieve the DataMart order status.'
      );
      error.statusCode = statusResult.statusCode;
      throw error;
    }

    const providerOrderStatus = extractDataMartOrderStatus(statusResult.body);
    if (!providerOrderStatus) {
      return res.status(502).json({
        success: false,
        reference,
        status: 'pending',
        deliveryStatus: 'unknown',
        message: 'We could not read the latest delivery update. Your wallet charge has been kept safe; please try again.',
      });
    }

    const providerResponse = statusResult.body;
    const mappedStatus = isDataMartOrderComplete(providerOrderStatus)
      ? 'success'
      : isDataMartOrderFailed(providerOrderStatus)
        ? 'refunded'
        : 'pending';

    const refreshed = await withTransaction(async client => {
      const lockedResult = await client.query(
        `SELECT * FROM transactions
         WHERE reference = $1 AND user_id = $2
         FOR UPDATE`,
        [reference, req.user.id]
      );

      if (!lockedResult.rows.length) {
        throw new Error('Wallet transaction was not found.');
      }

      const row = lockedResult.rows[0];
      if (row.status === 'success' || row.status === 'refunded') {
        return { row, changed: false };
      }
      if (!['pending', 'processing'].includes(String(row.status || '').toLowerCase())) {
        return { row, changed: false };
      }

      if (mappedStatus === 'success') {
        const update = await client.query(
          `UPDATE transactions
           SET status = 'success',
               delivered_at = COALESCE(delivered_at, NOW()),
               provider_reference = CASE
                    WHEN provider_reference = reference THEN $2
                    ELSE COALESCE(provider_reference, $2)
                  END,
               provider_response = $3::jsonb
           WHERE id = $1 AND status IN ('pending', 'processing')
           RETURNING *`,
          [row.id, providerReference, JSON.stringify(providerResponse)]
        );

        if (update.rowCount === 1) {
          const sellingPrice = Math.abs(Number(row.amount || 0));
          const providerCost = Number(row.provider_cost || 0);
          await recordBusinessPurchaseLedger(client, {
            transactionId: row.id,
            reference: row.reference,
            userId: row.user_id,
            service: 'data',
            sellingPrice,
            providerCost,
            network: row.purchase_network || null,
            checkerType: null,
            phone: String(row.subtitle || '').replace(/^To\s+/i, ''),
          });
        }

        return { row: update.rows[0] || row, changed: update.rowCount === 1 };
      }

      if (mappedStatus === 'refunded') {
        const refundAmount = Math.abs(Number(row.amount || 0));
        const userUpdate = await client.query(
          `UPDATE users
           SET balance = COALESCE(balance, 0) + $1,
               total_spent = GREATEST(0, COALESCE(total_spent, 0) - $1)
           WHERE id = $2
           RETURNING balance`,
          [refundAmount, row.user_id]
        );

        if (!userUpdate.rows.length) {
          throw new Error('Could not return the purchase amount to the wallet.');
        }

        const update = await client.query(
          `UPDATE transactions
           SET status = 'refunded',
               provider_reference = CASE
                    WHEN provider_reference = reference THEN $2
                    ELSE COALESCE(provider_reference, $2)
                  END,
               provider_response = $3::jsonb
           WHERE id = $1 AND status IN ('pending', 'processing')
           RETURNING *`,
          [row.id, providerReference, JSON.stringify(providerResponse)]
        );

        return {
          row: update.rows[0] || row,
          changed: update.rowCount === 1,
          balance: Number(userUpdate.rows[0].balance),
        };
      }

      const processingUpdate = await client.query(
        `UPDATE transactions
         SET status = 'processing',
             processing_at = COALESCE(processing_at, NOW()),
             provider_reference = CASE
                    WHEN provider_reference = reference THEN $2
                    ELSE COALESCE(provider_reference, $2)
                  END,
             provider_response = $3::jsonb
         WHERE id = $1 AND status IN ('pending', 'processing')
         RETURNING *`,
        [row.id, providerReference, JSON.stringify(providerResponse)]
      );
      row.status = 'processing';

      return { row: processingUpdate.rows[0] || row, changed: false };
    });

    // A concurrent reconciliation may have changed the row after the provider
    // lookup. Always report the final locked database state, not the stale
    // provider mapping from this request.
    const finalStatus = String(refreshed.row.status || 'pending').toLowerCase();
    const deliveryStatus = finalStatus === 'success'
      ? 'delivered'
      : finalStatus === 'refunded'
        ? 'refunded'
        : finalStatus === 'pending' || finalStatus === 'processing'
          ? 'processing'
          : finalStatus;

    return res.json({
      success: true,
      reference,
      status: finalStatus,
      deliveryStatus,
      ...buildOrderTimeline(refreshed.row),
      ...(refreshed.balance !== undefined ? { balance: refreshed.balance } : {}),
      message: deliveryStatus === 'delivered'
        ? 'Data delivery confirmed successfully.'
        : deliveryStatus === 'refunded'
          ? 'This order could not be completed. The amount has been returned to your AMG wallet.'
          : 'Your order is still processing. No new purchase has been submitted.',
    });

  } catch (error) {
    console.error('Wallet order status check failed:', {
      reference,
      message: error.message,
      statusCode: error.statusCode || null,
    });

    return res.status(error.statusCode || 502).json({
      success: false,
      reference,
      status: 'pending',
      deliveryStatus: 'unknown',
      message: 'We could not refresh your order status just now. Your wallet charge has not been changed.'
    });
  }
});

// --------------------------------------------------
// SECURE CHECKER DETAILS
// GET /api/transactions/:reference/details
// Only the purchasing account can retrieve its PIN.
// --------------------------------------------------

router.get('/:reference/details', authRequired, async (req, res) => {
  try {
    const result = await query(
      `SELECT d.provider_response
       FROM wallet_purchase_details d
       JOIN transactions t ON t.id = d.transaction_id
       WHERE t.reference = $1
         AND d.user_id = $2
         AND t.status = 'success'
       LIMIT 1`,
      [req.params.reference, req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Checker details are not available for this account.',
      });
    }

    const provider = result.rows[0].provider_response || {};
    const data = provider.data || {};

    return res.json({
      success: true,
      serialNumber: data.serialNumber || null,
      pin: data.pin || null,
    });

  } catch (error) {
    console.error('Checker details error:', error);

    return res.status(500).json({
      success: false,
      message: 'Could not retrieve checker details.',
    });
  }
});

// --------------------------------------------------
// WALLET PURCHASE
// Amount and title supplied by the browser are NOT trusted.
// --------------------------------------------------

router.post('/buy', authRequired, async (req, res) => {
  const {
    service,
    network,
    phone,
    bundle,
    tab,
  } = req.body || {};

  const phoneNumber = normalizePhone(phone);

  if (!phoneNumber) {
    return res.status(400).json({
      success: false,
      error: 'Enter a valid Ghana phone number.',
    });
  }

  const suppliedService = String(
    service || tab || ''
  ).trim().toLowerCase();
  const selectedDataNetwork = resolveWalletDataNetwork({
    service,
    tab,
    network,
  });

  const rawBundle = String(
    typeof bundle === 'object'
      ? bundle.capacity ||
        bundle.gb ||
        bundle.title ||
        bundle.bundleName ||
        ''
      : bundle || ''
  ).trim();

  let product;
  let canonicalService;
  let canonicalNetwork = null;
  let capacity = null;
  let checkerType = null;
  let transactionType;
  let title;
  let mtnVerification = null;

  try {
    // ----------------------------------------------
    // DATA BUNDLE
    // ----------------------------------------------

    if (selectedDataNetwork) {
      canonicalNetwork = selectedDataNetwork;

      const match = rawBundle.match(/(\d+(?:\.\d+)?)/);
      capacity = match ? Number(match[1]) : null;

      if (
        !capacity ||
        !Number.isFinite(capacity) ||
        capacity <= 0
      ) {
        return res.status(400).json({
          success: false,
          error: 'Select a valid data bundle.',
        });
      }

      const result = await query(
        `SELECT id, bundle_name, network, capacity,
                agent_price, quick_price, provider_price
         FROM service_prices
         WHERE LOWER(service) = 'data'
           AND UPPER(network) = $1
           AND capacity = $2
           AND is_active = true
           AND provider_available = true
           AND provider_price IS NOT NULL
           AND provider_price >= 0
           AND (CASE WHEN $3 = 'agent' THEN agent_price ELSE quick_price END) > 0
           AND (CASE WHEN $3 = 'agent' THEN agent_price ELSE quick_price END) >= provider_price
         LIMIT 1`,
        [canonicalNetwork, capacity, req.user.role]
      );

      if (!result.rows.length) {
        return res.status(400).json({
          success: false,
          error: 'This data bundle is not currently available for wallet purchase.',
        });
      }

      product = result.rows[0];
      canonicalService = 'data';

      transactionType =
        canonicalNetwork === 'YELLO' ? 'yello' :
        canonicalNetwork === 'TELECEL' ? 'telecel' : 'at';

      title = product.bundle_name ||
        `${capacity}GB Data Bundle`;

    // ----------------------------------------------
    // RESULT CHECKER
    // ----------------------------------------------

    } else if (
      ['checker', 'waec', 'bece'].includes(suppliedService)
    ) {
      const text = rawBundle.toUpperCase();

      checkerType =
        text.includes('BECE') ? 'BECE' :
        text.includes('WAEC') || text.includes('WASSCE')
          ? 'WAEC'
          : null;

      if (!checkerType) {
        return res.status(400).json({
          success: false,
          error: 'Select WAEC or BECE result checker.',
        });
      }

      const result = await query(
        `SELECT id, bundle_name, checker_type,
                agent_price, quick_price, provider_price
         FROM service_prices
         WHERE LOWER(service) = 'checker'
           AND UPPER(checker_type) = $1
           AND is_active = true
           AND provider_available = true
           AND provider_price IS NOT NULL
           AND provider_price >= 0
           AND (CASE WHEN $2 = 'agent' THEN agent_price ELSE quick_price END) > 0
           AND (CASE WHEN $2 = 'agent' THEN agent_price ELSE quick_price END) >= provider_price
         LIMIT 1`,
        [checkerType, req.user.role]
      );

      if (!result.rows.length) {
        return res.status(400).json({
          success: false,
          error: `${checkerType} checker is not currently available for wallet purchase.`,
        });
      }

      product = result.rows[0];

      // Check stock before taking wallet funds.
      await checkCheckerStock(checkerType);

      canonicalService = 'checker';
      transactionType = 'checker';
      title = product.bundle_name ||
        `${checkerType} Result Checker`;

    } else {
      return res.status(400).json({
        success: false,
        error: 'This purchase service is not supported.',
      });
    }

    // ----------------------------------------------
    // VALIDATE SERVER-SIDE PRICING
    // ----------------------------------------------

    const sellingPrice = money(req.user.role === 'agent' ? product.agent_price : product.quick_price);
    const providerCost = money(product.provider_price);

    if (
      sellingPrice === null ||
      providerCost === null ||
      sellingPrice <= 0 ||
      providerCost < 0 ||
      sellingPrice < providerCost
    ) {
      return res.status(503).json({
        success: false,
        error: req.user.role === 'agent' ? 'AMG agent wholesale pricing is not valid. Please contact support.' : 'Customer service pricing is not valid. Please contact support.',
      });
    }

    // Verify MTN serviceability before reserving or deducting wallet funds.
    if (
      canonicalService === 'data' &&
      canonicalNetwork === 'YELLO' &&
      isMtnVerificationEnabled()
    ) {
      mtnVerification = await verifyMtnDataOrder({
        phone: phoneNumber,
        capacity,
      });
    }

    const reference = `AMG-BUY-${crypto.randomUUID()}`;
    // DataMart tracks orders by the custom ref submitted to its purchase API.
    // Keep that provider lookup key distinct from the customer-facing AMG ref.
    const providerReference = canonicalService === 'data'
      ? `AMG-BUY-PROVIDER-${crypto.randomUUID()}`
      : null;
    const transactionId = crypto.randomUUID();

    // ----------------------------------------------
    // RESERVE WALLET MONEY ATOMICALLY
    // ----------------------------------------------

    const reservation = await withTransaction(async client => {
      const userResult = await client.query(
        `SELECT id, balance, total_spent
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

      const balance = Number(
        userResult.rows[0].balance || 0
      );

      if (balance < sellingPrice) {
        throw Object.assign(
          new Error(
            'Insufficient wallet balance. Please top up your wallet.'
          ),
          { status: 400 }
        );
      }

      const updated = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) - $1,
             total_spent = COALESCE(total_spent, 0) + $1
         WHERE id = $2
         RETURNING balance`,
        [sellingPrice, req.user.id]
      );

      await client.query(
        `INSERT INTO transactions
          (id, user_id, type, title, subtitle, reference,
           amount, status, provider_cost, profit,
           purchase_network, purchase_capacity, provider_reference, created_at, processing_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 'pending', $8, $9, $10, $11, $12, NOW(), NOW())`,
        [
          transactionId,
          req.user.id,
          transactionType,
          title,
          `To ${phoneNumber}`,
          reference,
          -sellingPrice,
          providerCost,
          null,
          canonicalNetwork,
          canonicalService === 'data' ? capacity : null,
          providerReference,
        ]
      );

      return {
        balance: Number(updated.rows[0].balance),
      };
    });

    // ----------------------------------------------
    // CALL DATAMART OUTSIDE DATABASE TRANSACTION
    // ----------------------------------------------

    let providerResult;

    try {
      if (canonicalService === 'data') {
        providerResult = await purchaseData({
          phone: phoneNumber,
          network: canonicalNetwork,
          capacity,
          providerReference,
        });
      } else {
        providerResult = await purchaseChecker({
          phone: phoneNumber,
          checkerType,
          reference,
        });
      }

    } catch (providerError) {
      const stockRejected = isOutOfStockRejection(providerError);
      if (stockRejected) {
        await markProductUnavailable(product?.id, reference);
      }

      console.error('Wallet purchase fulfilment error:', {
        reference,
        message: providerError.message,
        statusCode: providerError.statusCode || null,
        uncertain: Boolean(providerError.uncertain),
      });

      // --------------------------------------------
      // UNCERTAIN DELIVERY: NEVER AUTOMATICALLY REFUND
      // --------------------------------------------

      if (providerError.uncertain) {
        const uncertainProviderBody = providerError.providerBody || null;
        const uncertainProviderReference = getProviderOrderReference(
          uncertainProviderBody,
          reference,
          providerReference
        ) || providerReference;
        const costEvidence = extractActualProviderCost(uncertainProviderBody);

        await withTransaction(async client => {
          await client.query(
            `UPDATE transactions
             SET status = 'pending',
                 provider_reference = COALESCE($2, provider_reference),
                 provider_response = COALESCE($3::jsonb, provider_response),
                 actual_provider_cost = CASE WHEN $4 = 'confirmed' THEN $5 ELSE actual_provider_cost END,
                 provider_reported_price = COALESCE($6, provider_reported_price),
                 actual_provider_cost_status = CASE
                   WHEN $4 IN ('confirmed','reported_only','mismatch') THEN $4
                   ELSE actual_provider_cost_status
                 END,
                 actual_provider_cost_source = COALESCE($7, actual_provider_cost_source),
                 actual_provider_balance_before = COALESCE($8, actual_provider_balance_before),
                 actual_provider_balance_after = COALESCE($9, actual_provider_balance_after),
                 actual_provider_cost_confirmed_at = CASE
                   WHEN $4 = 'confirmed' THEN COALESCE(actual_provider_cost_confirmed_at, NOW())
                   ELSE actual_provider_cost_confirmed_at
                 END,
                 profit = NULL
             WHERE id = $1 AND status = 'pending'`,
            [
              transactionId,
              uncertainProviderReference,
              uncertainProviderBody ? JSON.stringify(uncertainProviderBody) : null,
              costEvidence.status,
              costEvidence.actualProviderCost,
              costEvidence.reportedPrice,
              costEvidence.source,
              costEvidence.balanceBefore,
              costEvidence.balanceAfter,
            ]
          );

          if (costEvidence.status === 'confirmed') {
            await recordPendingProviderCost(client, {
              transactionId,
              reference,
              userId: req.user.id,
              service: canonicalService,
              network: canonicalNetwork,
              phone: phoneNumber,
              sourceType: 'wallet_purchase',
              evidence: costEvidence,
            });
          }
        });

        return res.status(200).json({
          success: true,
          reference,
          status: 'pending',
          deliveryStatus: 'processing',
          chargedAmount: sellingPrice,
          balance: reservation.balance,

          message: [
            mtnVerification?.notice,
            'Your order is being processed. We will update its status when DataMart reports the result.',
          ].filter(Boolean).join(' '),
          mtnActivationNotice: mtnVerification?.notice || null,
        });
      }

      // --------------------------------------------
      // DEFINITE REJECTION: REFUND EXACTLY ONCE
      // --------------------------------------------

      const refund = await withTransaction(async client => {
        const locked = await client.query(
          `SELECT id, user_id, amount, status
           FROM transactions
           WHERE id = $1
           FOR UPDATE`,
          [transactionId]
        );

        if (
          !locked.rows.length ||
          locked.rows[0].status !== 'pending'
        ) {
          return { refunded: false };
        }

        const refundAmount = Math.abs(
          Number(locked.rows[0].amount)
        );

        const user = await client.query(
          `UPDATE users
           SET balance = COALESCE(balance, 0) + $1,
               total_spent = GREATEST(
                 0,
                 COALESCE(total_spent, 0) - $1
               )
           WHERE id = $2
           RETURNING balance`,
          [refundAmount, locked.rows[0].user_id]
        );

        if (!user.rows.length) {
          throw new Error(
            'Could not return the purchase amount to the wallet.'
          );
        }

        await client.query(
          `UPDATE transactions
           SET status = 'refunded'
           WHERE id = $1
             AND status = 'pending'`,
          [transactionId]
        );

        return {
          refunded: true,
          balance: Number(user.rows[0].balance),
        };
      });

      return res.status(200).json({
        success: true,
        reference,

        status: refund.refunded
          ? 'refunded'
          : 'pending',

        deliveryStatus: refund.refunded
          ? 'failed'
          : 'unknown',

        refunded: refund.refunded,
        chargedAmount: sellingPrice,

        balance: refund.balance ?? reservation.balance,

        message: refund.refunded
          ? (stockRejected
              ? `This package is currently unavailable. GH₵${sellingPrice.toFixed(2)} has been returned to your AMG wallet.`
              : `We couldn't complete this purchase. GH₵${sellingPrice.toFixed(2)} has been returned to your AMG wallet.`)
          : 'Your purchase needs a quick review. Please contact AMG support with your reference.',
      });
    }

    const providerOrderReference = canonicalService === 'data'
      ? (getProviderOrderReference(providerResult, reference, providerReference) || providerReference)
      : getProviderOrderReference(providerResult, reference);

    const providerOrderStatus = canonicalService === 'data'
      ? extractDataMartOrderStatus(providerResult)
      : null;

    if (canonicalService === 'data' && !isDataMartOrderComplete(providerOrderStatus)) {
      const pendingCostEvidence = extractActualProviderCost(providerResult);

      await withTransaction(async client => {
        const locked = await client.query(
          `SELECT id, status
           FROM transactions
           WHERE id = $1
           FOR UPDATE`,
          [transactionId]
        );

        if (!locked.rows.length) {
          throw new Error('Wallet transaction could not be found.');
        }
        if (locked.rows[0].status !== 'pending') return;

        await client.query(
          `UPDATE transactions
           SET status = 'pending',
               provider_reference = COALESCE($2, provider_reference),
               provider_response = $3::jsonb,
               actual_provider_cost = CASE WHEN $4 = 'confirmed' THEN $5 ELSE actual_provider_cost END,
               provider_reported_price = COALESCE($6, provider_reported_price),
               actual_provider_cost_status = CASE
                 WHEN $4 IN ('confirmed','reported_only','mismatch') THEN $4
                 ELSE actual_provider_cost_status
               END,
               actual_provider_cost_source = COALESCE($7, actual_provider_cost_source),
               actual_provider_balance_before = COALESCE($8, actual_provider_balance_before),
               actual_provider_balance_after = COALESCE($9, actual_provider_balance_after),
               actual_provider_cost_confirmed_at = CASE
                 WHEN $4 = 'confirmed' THEN COALESCE(actual_provider_cost_confirmed_at, NOW())
                 ELSE actual_provider_cost_confirmed_at
               END,
               profit = NULL
           WHERE id = $1 AND status = 'pending'`,
          [
            transactionId,
            providerOrderReference,
            JSON.stringify(providerResult),
            pendingCostEvidence.status,
            pendingCostEvidence.actualProviderCost,
            pendingCostEvidence.reportedPrice,
            pendingCostEvidence.source,
            pendingCostEvidence.balanceBefore,
            pendingCostEvidence.balanceAfter,
          ]
        );

        if (pendingCostEvidence.status === 'confirmed') {
          await recordPendingProviderCost(client, {
            transactionId,
            reference,
            userId: req.user.id,
            service: canonicalService,
            network: canonicalNetwork,
            phone: phoneNumber,
            sourceType: 'wallet_purchase',
            evidence: pendingCostEvidence,
          });
        }
      });

      return res.status(200).json({
        success: true,
        reference,
        status: 'pending',
        deliveryStatus: 'processing',
        chargedAmount: sellingPrice,
        balance: reservation.balance,
        message: 'Purchase submitted successfully.',
        order: {
          network: canonicalNetwork,
          capacity,
          orderStatus: providerOrderStatus || 'pending',
        },
      });
    }

    const costEvidence = extractActualProviderCost(providerResult);

    // ----------------------------------------------
    // PROVIDER CONFIRMED DELIVERY
    // SAVE SUCCESS, CHECKER DETAILS AND BUSINESS
    // FINANCE LEDGER ENTRIES ATOMICALLY.
    // ----------------------------------------------

    await withTransaction(async client => {
      const locked = await client.query(
        `SELECT id, status
         FROM transactions
         WHERE id = $1
         FOR UPDATE`,
        [transactionId]
      );

      if (!locked.rows.length) {
        throw new Error(
          'Wallet transaction could not be found.'
        );
      }

      if (locked.rows[0].status === 'success') {
        return;
      }

      if (locked.rows[0].status !== 'pending') {
        throw new Error(
          'Wallet transaction is not in a completable state.'
        );
      }

      if (canonicalService === 'checker') {
        await client.query(
          `INSERT INTO wallet_purchase_details
            (id, transaction_id, user_id, provider_response)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (transaction_id) DO NOTHING`,
          [
            crypto.randomUUID(),
            transactionId,
            req.user.id,
            JSON.stringify(providerResult),
          ]
        );
      }

      const completed = await client.query(
        `UPDATE transactions
         SET status = 'success',
             delivered_at = COALESCE(delivered_at, NOW()),
             provider_reference = COALESCE($2, provider_reference),
             provider_response = COALESCE($3::jsonb, provider_response),
             actual_provider_cost = CASE WHEN $4 = 'confirmed' THEN $5 ELSE actual_provider_cost END,
             provider_reported_price = COALESCE($6, provider_reported_price),
             actual_provider_cost_status = CASE
               WHEN $4 IN ('confirmed','reported_only','mismatch') THEN $4
               ELSE actual_provider_cost_status
             END,
             actual_provider_cost_source = COALESCE($7, actual_provider_cost_source),
             actual_provider_balance_before = COALESCE($8, actual_provider_balance_before),
             actual_provider_balance_after = COALESCE($9, actual_provider_balance_after),
             actual_provider_cost_confirmed_at = CASE
               WHEN $4 = 'confirmed' THEN COALESCE(actual_provider_cost_confirmed_at, NOW())
               ELSE actual_provider_cost_confirmed_at
             END,
             profit = CASE WHEN $4 = 'confirmed' THEN ROUND(ABS(amount) - $5, 2) ELSE NULL END
         WHERE id = $1 AND status = 'pending'
         RETURNING id`,
        [
          transactionId,
          providerOrderReference,
          JSON.stringify(providerResult),
          costEvidence.status,
          costEvidence.actualProviderCost,
          costEvidence.reportedPrice,
          costEvidence.source,
          costEvidence.balanceBefore,
          costEvidence.balanceAfter,
        ]
      );

      // Only post the business ledger when this request
      // actually changes the transaction to success.
      if (completed.rowCount === 1) {
        await recordBusinessPurchaseLedger(client, {
          transactionId,
          reference,
          userId: req.user.id,
          service: canonicalService,
          sellingPrice,
          providerCost: costEvidence.status === 'confirmed'
            ? costEvidence.actualProviderCost
            : 0,
          network: canonicalNetwork,
          checkerType,
          phone: phoneNumber,
        });
      }
    });

    // Push delivery is best-effort and never changes the purchase result.
    sendPushToUser(req.user.id, {
      title:'Your AMG order is complete',
      body:'Your service purchase has been completed successfully.',
      url:'/transactions.html',
      tag:'amg-order-customer-'+reference
    }).catch(error => console.warn('Customer order push failed:',error.message));
    sendPushToAdmins({
      title:'New completed service order',
      body:'A customer service order has been delivered successfully.',
      url:'/admin/transactions.html',
      tag:'amg-order-admin-'+reference
    }).catch(error => console.warn('Admin order push failed:',error.message));

    // ----------------------------------------------
    // SUCCESS RESPONSE
    // NEVER RETURN CHECKER PIN HERE
    // ----------------------------------------------

    const providerData = providerResult?.data || {};

    return res.json({
      success: true,
      reference,
      status: 'success',
      deliveryStatus: 'delivered',
      message: mtnVerification?.notice || 'Purchase completed successfully.',
      mtnActivationNotice: mtnVerification?.notice || null,
      chargedAmount: sellingPrice,
      balance: reservation.balance,

      order: {
        network: canonicalNetwork,
        capacity,
        checkerType,
        orderStatus: providerData.orderStatus || 'completed',

        // Checker credentials must be fetched separately
        // through the authenticated details endpoint.
        detailsAvailable: canonicalService === 'checker',
      },
    });

  } catch (error) {
    console.error('Wallet purchase error:', error);

    if (isOutOfStockRejection(error) && product?.id) {
      await markProductUnavailable(product.id, null);
    }

    return res.status(
      error.status || error.statusCode || 500
    ).json({
      success: false,
      error: isOutOfStockRejection(error)
        ? 'This product is currently unavailable. Please choose another package.'
        : error.isProviderError
          ? 'We could not complete the purchase just now. Please try again shortly.'
          : customerSafePurchaseError(error, 'Purchase could not be completed.'),
    });
  }
});

export default router;
