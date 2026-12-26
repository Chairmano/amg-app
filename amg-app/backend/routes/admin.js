
// backend/routes/admin.js
// Admin-only routes.
// Secure withdrawals with Paystack balance checks,
// OTP finalization, payout verification and AMG revenue tracking.
//
// Finance integration:
// - Records actual withdrawal service-fee revenue.
// - Keeps estimated Paystack fees separate from actual expenses.
// - Prevents duplicate business ledger entries.
// - Preserves financial audit records.
// - Does not move or invent real cash balances.
//
// Sales reporting:
// - Counts successful Data Bundle and Result Checker purchases only.
// - Separates Quick Purchase and Wallet Purchase.
// - Excludes deposits, withdrawals, refunds and adjustments.
// - Preserves original transaction timestamps.
// - Does not double-count transactions.

import express from 'express';
import crypto from 'crypto';

import {
  query,
  initDB,
  withTransaction
} from '../lib/db.js';

import {
  authRequired,
  hashPassword
} from '../lib/auth.js';

import {
  paystackCheckTransferBalance,
  paystackGetBalance,
  paystackCreateMomoRecipient,
  paystackTransfer,
  paystackVerifyTransfer,
  paystackFinalizeTransfer
} from '../lib/paystack.js';

import {
  recordBusinessPurchaseLedger,
  recordPaystackWithdrawalFee,
} from '../lib/business-ledger.js';
import { validatePaystackPayoutIdentity } from '../lib/financial-safety.js';

const router = express.Router();

const ESTIMATED_PAYSTACK_TRANSFER_FEE = 1;

// --------------------------------------------------
// ADMIN AUTHENTICATION
// --------------------------------------------------

async function adminRequired(req, res, next) {
  try {
    await initDB();

    const result = await query(
      'SELECT id, role, blocked FROM users WHERE id = $1',
      [req.user.id]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        success: false,
        error: 'User not found'
      });
    }

    if (result.rows[0].blocked) {
      return res.status(403).json({
        success: false,
        error: 'Account blocked'
      });
    }

    if (result.rows[0].role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Admin only'
      });
    }

    return next();
  } catch (error) {
    console.error('Admin check:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Admin check failed'
    });
  }
}

router.use(authRequired, adminRequired);

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function tierFromSales(sales) {
  const amount = Number(sales || 0);

  if (amount >= 10000) return 'diamond';
  if (amount >= 1000) return 'gold';

  return 'bronze';
}

function isWithdrawal(transaction) {
  return ['withdraw', 'withdrawal'].includes(
    String(transaction.type || '').toLowerCase()
  );
}

function extractPhone(subtitle) {
  return String(subtitle || '')
    .replace(/^To\s+/i, '')
    .trim()
    .replace(/[\s-]/g, '');
}

function normalizePaystackStatus(status) {
  return String(status || 'pending').toLowerCase().trim();
}

function isFailedPayout(status) {
  return [
    'failed',
    'reversed',
    'abandoned',
    'blocked',
    'rejected'
  ].includes(status);
}

function money(value) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return NaN;
  }

  return Math.round(
    (number + Number.EPSILON) * 100
  ) / 100;
}

function routeError(res, error, fallback) {
  if (error.status) {
    return res.status(error.status).json({
      success: false,
      error: error.message
    });
  }

  console.error(fallback, error.message);

  return res.status(500).json({
    success: false,
    error: fallback
  });
}

// --------------------------------------------------
// PURCHASE REPORTING QUERY
// --------------------------------------------------
//
// Actual transaction formats used by AMG:
//
// Quick Purchase:
//   type: data or checker
//   title: Quick Purchase - Data Bundle / Result Checker
//   subtitle: Quick Purchase: PRODUCT | To PHONE
//
// Wallet Purchase:
//   reference: AMG-BUY-...
//   type: yello, telecel, at or checker
//   title: actual bundle/checker package name
//   subtitle: To PHONE
//
// Only successful transactions are counted by the
// reporting queries below.
//
// One transaction produces one purchase row.
// No business-ledger entries are joined, so sales
// cannot be duplicated by ledger records.
//

const PURCHASE_ROWS_CTE = `
WITH purchase_rows AS (
  SELECT
    t.id,
    t.user_id,
    t.type,
    t.title,
    t.subtitle,
    t.reference,
    t.amount,
    t.status,
    t.created_at,

    u.full_name,
    u.email,
    u.phone AS customer_phone,

    CASE
      WHEN COALESCE(t.reference, '') LIKE 'AMG-BUY-%' THEN true
      WHEN
        COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
        OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
      THEN (
        p.payment_status = 'paid'
        AND (
          p.status IN ('delivered', 'done')
          OR p.delivery_status = 'delivered'
        )
      )
      ELSE false
    END AS delivery_confirmed,

    CASE
      WHEN
        COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
        OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
      THEN 'Quick Purchase'

      WHEN
        COALESCE(t.reference, '') LIKE 'AMG-BUY-%'
        AND LOWER(COALESCE(t.type, '')) IN (
          'yello',
          'telecel',
          'at',
          'checker'
        )
      THEN 'Wallet Purchase'

      ELSE NULL
    END AS purchase_source,

    CASE
      WHEN LOWER(COALESCE(t.type, '')) = 'checker'
      THEN 'Result Checker'

      WHEN LOWER(COALESCE(t.type, '')) IN (
        'data',
        'yello',
        'telecel',
        'at',
        'at_premium'
      )
      THEN 'Data Bundle'

      ELSE NULL
    END AS purchase_service,

    CASE
      WHEN
        COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
        OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
      THEN
        COALESCE(
          NULLIF(
            BTRIM(
              SPLIT_PART(
                SPLIT_PART(
                  COALESCE(t.subtitle, ''),
                  'Quick Purchase: ',
                  2
                ),
                ' | To ',
                1
              )
            ),
            ''
          ),
          NULLIF(
            BTRIM(
              REGEXP_REPLACE(
                COALESCE(t.title, ''),
                '^Quick Purchase[[:space:]]*-[[:space:]]*',
                '',
                'i'
              )
            ),
            ''
          ),
          'Package not recorded'
        )

      ELSE COALESCE(
        NULLIF(BTRIM(t.title), ''),
        'Package not recorded'
      )
    END AS package_name,

    CASE
      WHEN
        COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
        OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
      THEN
        COALESCE(
          NULLIF(
            BTRIM(
              SPLIT_PART(
                SPLIT_PART(
                  COALESCE(t.subtitle, ''),
                  ' | To ',
                  2
                ),
                ' | ',
                1
              )
            ),
            ''
          ),
          NULLIF(BTRIM(u.phone), ''),
          'Not recorded'
        )

      WHEN COALESCE(t.subtitle, '') ILIKE 'To %'
      THEN
        COALESCE(
          NULLIF(
            BTRIM(
              REGEXP_REPLACE(
                COALESCE(t.subtitle, ''),
                '^To[[:space:]]*',
                '',
                'i'
              )
            ),
            ''
          ),
          NULLIF(BTRIM(u.phone), ''),
          'Not recorded'
        )

      ELSE COALESCE(
        NULLIF(BTRIM(u.phone), ''),
        'Not recorded'
      )
    END AS recipient_phone

  FROM transactions t
  LEFT JOIN users u ON u.id = t.user_id
  LEFT JOIN pending_payments p ON p.reference = t.reference
)
`;

// Reusable sales summary.
// Deliberately uses status = 'success' only.
// Wallet purchases are marked success after provider delivery.
// Quick Purchases are recorded after successful payment verification.

const PURCHASE_SALES_SUMMARY_SQL = `
  ${PURCHASE_ROWS_CTE}

  SELECT
    COALESCE(
      SUM(ABS(amount)),
      0
    )::float AS total_sales,

    COALESCE(
      SUM(ABS(amount)) FILTER (
        WHERE purchase_source = 'Quick Purchase'
      ),
      0
    )::float AS quick_purchase_sales,

    COALESCE(
      SUM(ABS(amount)) FILTER (
        WHERE purchase_source = 'Wallet Purchase'
      ),
      0
    )::float AS wallet_purchase_sales,

    COALESCE(
      SUM(ABS(amount)) FILTER (
        WHERE purchase_service = 'Data Bundle'
      ),
      0
    )::float AS data_bundle_sales,

    COALESCE(
      SUM(ABS(amount)) FILTER (
        WHERE purchase_service = 'Result Checker'
      ),
      0
    )::float AS result_checker_sales

  FROM purchase_rows

  WHERE LOWER(COALESCE(status, '')) = 'success'
    AND delivery_confirmed = true
    AND purchase_source IS NOT NULL
    AND purchase_service IS NOT NULL
`;

// Safely restores a withdrawal to pending only when we know
// that no Paystack transfer request was initiated.
//
// This must NEVER be used after paystackTransfer() has been called.

async function restoreUnsubmittedWithdrawal(txn) {
  return query(
    `UPDATE transactions
     SET status = 'pending',
         payout_reference = NULL,
         payout_recipient_code = NULL,
         payout_transfer_code = NULL,
         processed_by = NULL,
         processed_at = NULL,
         admin_note = $1
     WHERE id = $2
       AND status = 'processing'
       AND payout_reference = $3`,
    [
      'Approval could not reach the Paystack transfer stage. No payout transfer was submitted. Withdrawal restored to pending.',
      txn.id,
      txn.payout_reference
    ]
  );
}

// --------------------------------------------------
// WITHDRAWAL REVENUE + CENTRAL BUSINESS LEDGER
// --------------------------------------------------

async function recordWithdrawalRevenue(client, txn, verifiedPayout = null) {
  const principal = money(Math.abs(Number(txn.amount)));
  const serviceFee = money(txn.withdrawal_fee || 0);

  if (
    !Number.isFinite(principal) ||
    principal <= 0 ||
    !Number.isFinite(serviceFee) ||
    serviceFee < 0
  ) {
    throw new Error(
      'Invalid withdrawal amount or service fee. Revenue was not recorded.'
    );
  }

  // Paystack transfer verification reports fee_charged in the currency
  // subunit (pesewas for GHS). Only that provider-confirmed value is booked
  // as an actual expense. The GH₵1 fallback remains explicitly estimated.
  const providerFeePesewas = verifiedPayout?.feeChargedPesewas;
  const savedFeePesewas = txn.payout_fee_status === 'confirmed'
    ? Math.round(Number(txn.payout_fee) * 100)
    : null;
  const actualFeePesewas = Number.isSafeInteger(providerFeePesewas) &&
    providerFeePesewas >= 0
      ? providerFeePesewas
      : savedFeePesewas;
  const hasActualFee = Number.isSafeInteger(actualFeePesewas) &&
    actualFeePesewas >= 0;
  const paystackFee = hasActualFee
    ? money(actualFeePesewas / 100)
    : ESTIMATED_PAYSTACK_TRANSFER_FEE;

  await recordPaystackWithdrawalFee(client, {
    transactionId: txn.id,
    payoutReference: txn.payout_reference,
    feePesewas: actualFeePesewas,
    transferStatus: verifiedPayout?.transferStatus || null,
    createdBy: txn.processed_by || null,
  });
  const feeStatus = hasActualFee ? 'confirmed' : 'estimated';
  const netProfit = money(serviceFee - paystackFee);

  await client.query(
    `INSERT INTO withdrawal_revenue (
      id, transaction_id, user_id, withdrawal_reference, payout_reference,
      withdrawal_amount, service_fee, paystack_fee, net_profit,
      paystack_fee_status, status, paystack_fee_confirmed_at,
      paystack_response, created_at, updated_at
    )
    VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'completed',
      CASE WHEN $10 = 'confirmed' THEN NOW() ELSE NULL END,
      $11::jsonb,NOW(),NOW()
    )
    ON CONFLICT (transaction_id) DO UPDATE SET
      withdrawal_amount = EXCLUDED.withdrawal_amount,
      service_fee = EXCLUDED.service_fee,
      payout_reference = EXCLUDED.payout_reference,
      paystack_fee = CASE
        WHEN EXCLUDED.paystack_fee_status = 'confirmed'
          THEN EXCLUDED.paystack_fee
        ELSE withdrawal_revenue.paystack_fee
      END,
      net_profit = CASE
        WHEN EXCLUDED.paystack_fee_status = 'confirmed'
          THEN EXCLUDED.net_profit
        ELSE withdrawal_revenue.net_profit
      END,
      paystack_fee_status = CASE
        WHEN EXCLUDED.paystack_fee_status = 'confirmed'
          THEN 'confirmed'
        ELSE withdrawal_revenue.paystack_fee_status
      END,
      paystack_fee_confirmed_at = COALESCE(
        EXCLUDED.paystack_fee_confirmed_at,
        withdrawal_revenue.paystack_fee_confirmed_at
      ),
      paystack_response = COALESCE(
        EXCLUDED.paystack_response,
        withdrawal_revenue.paystack_response
      ),
      status = 'completed',
      updated_at = NOW()`,
    [
      'wr-' + crypto.randomUUID(),
      txn.id,
      txn.user_id,
      txn.reference,
      txn.payout_reference,
      principal,
      serviceFee,
      paystackFee,
      netProfit,
      feeStatus,
      hasActualFee
        ? JSON.stringify({
            feeChargedPesewas: actualFeePesewas,
            feeChargedGHS: paystackFee,
            currency: 'GHS',
            transferStatus: verifiedPayout?.transferStatus || null,
          })
        : null,
    ]
  );

  if (serviceFee > 0) {
    await client.query(
      `INSERT INTO business_ledger_entries (
        id, entry_type, category, direction, amount, currency,
        source_type, source_id, reference, description, status,
        cash_account_id, metadata, created_by, created_at, updated_at
      )
      VALUES (
        $1,'revenue','withdrawal_service_fee','credit',$2,'GHS',
        'withdrawal',$3,$4,$5,'posted',NULL,$6::jsonb,$7,NOW(),NOW()
      )
      ON CONFLICT (
        source_type, source_id, entry_type, category
      )
      WHERE source_type IS NOT NULL AND source_id IS NOT NULL
      DO UPDATE SET
        amount = EXCLUDED.amount,
        metadata = EXCLUDED.metadata,
        reference = EXCLUDED.reference,
        description = EXCLUDED.description,
        updated_at = NOW()`,
      [
        'bl-' + crypto.randomUUID(),
        serviceFee,
        txn.id,
        txn.payout_reference || txn.reference || txn.id,
        'AMG withdrawal service fee earned after confirmed successful payout.',
        JSON.stringify({
          withdrawalTransactionId: txn.id,
          withdrawalAmount: principal,
          serviceFee,
          payoutReference: txn.payout_reference || null,
          paystackFee,
          paystackFeeStatus: feeStatus,
        }),
        txn.processed_by || null,
      ]
    );
  }

}

// --------------------------------------------------
// COMPLETE WITHDRAWAL
// --------------------------------------------------

async function completeWithdrawal(txn, note, verifiedPayout) {
  return withTransaction(async client => {
    const result = await client.query(
      `SELECT *
       FROM transactions
       WHERE id = $1
         AND payout_reference = $2
         AND type IN ('withdraw','withdrawal')
       FOR UPDATE`,
      [txn.id, txn.payout_reference]
    );

    if (!result.rows.length) {
      throw new Error(
        'Withdrawal or payout reference not found'
      );
    }

    const current = result.rows[0];
    const identityError = validatePaystackPayoutIdentity(
      verifiedPayout,
      current
    );

    if (identityError) {
      throw new Error(identityError);
    }

    if (current.status === 'completed') {
      await recordWithdrawalRevenue(client, current, verifiedPayout);

      return {
        alreadyCompleted: true
      };
    }

    if (!['processing', 'payout_failed'].includes(current.status)) {
      throw new Error(
        `Cannot complete withdrawal with status ${current.status}`
      );
    }

    await client.query(
      `UPDATE transactions
       SET status = 'completed',
           admin_note = $1
       WHERE id = $2`,
      [note, current.id]
    );

    await recordWithdrawalRevenue(client, {
      ...current,
      status: 'completed'
    }, verifiedPayout);

    return {
      alreadyCompleted: false
    };
  });
}

async function recordVerifiedPayoutFee(txn, verifiedPayout) {
  return withTransaction(async client => {
    return recordPaystackWithdrawalFee(client, {
      transactionId: txn.id,
      payoutReference: txn.payout_reference,
      feePesewas: verifiedPayout?.feeChargedPesewas,
      transferStatus: verifiedPayout?.transferStatus || null,
      createdBy: txn.processed_by || null,
    });
  });
}

// --------------------------------------------------
// STATS
// --------------------------------------------------

router.get('/stats', async (req, res) => {
  try {
    const users = await query(
      'SELECT COUNT(*)::int AS c FROM users'
    );

    const admins = await query(
      "SELECT COUNT(*)::int AS c FROM users WHERE role = 'admin'"
    );

    const blocked = await query(
      'SELECT COUNT(*)::int AS c FROM users WHERE blocked = true'
    );

    const wallet = await query(
      'SELECT COALESCE(SUM(balance),0)::float AS total FROM users'
    );

    const txns = await query(
      'SELECT COUNT(*)::int AS c FROM transactions'
    );

    const deposits = await query(`
      SELECT COALESCE(SUM(amount),0)::float AS s
      FROM transactions
      WHERE type = 'deposit'
        AND status IN ('completed','success')
    `);

    // Only successful Data Bundle and Result Checker purchases.
    // Deposits, withdrawals, adjustments and refunds are excluded.

    const salesSummary = await query(
      PURCHASE_SALES_SUMMARY_SQL
    );

    const pendingW = await query(`
      SELECT COUNT(*)::int AS c
      FROM transactions
      WHERE type IN ('withdraw','withdrawal')
        AND status = 'pending'
    `);

    const revenue = await query(`
      SELECT
        COALESCE(SUM(service_fee),0)::float AS service_fees,
        COALESCE(SUM(paystack_fee),0)::float AS paystack_fees,
        COALESCE(SUM(paystack_fee) FILTER (
          WHERE paystack_fee_status = 'confirmed'
        ),0)::float AS actual_paystack_fees,
        COALESCE(SUM(paystack_fee) FILTER (
          WHERE paystack_fee_status <> 'confirmed'
        ),0)::float AS estimated_paystack_fees,
        COALESCE(SUM(net_profit) FILTER (
          WHERE paystack_fee_status = 'confirmed'
        ),0)::float AS confirmed_net_profit,
        COALESCE(SUM(net_profit) FILTER (
          WHERE paystack_fee_status <> 'confirmed'
        ),0)::float AS estimated_net_profit,
        COUNT(*)::int AS successful_payouts
      FROM withdrawal_revenue
      WHERE status = 'completed'
    `);

    const sales = salesSummary.rows[0];

    return res.json({
      success: true,
      stats: {
        totalUsers: users.rows[0].c,
        totalAdmins: admins.rows[0].c,
        blockedUsers: blocked.rows[0].c,
        totalWalletBalance: wallet.rows[0].total,
        totalTransactions: txns.rows[0].c,
        totalDeposits: deposits.rows[0].s,

        // Existing frontend field retained.
        // It now correctly represents service purchase sales.
        totalSpent: sales.total_sales,

        // Additional sales breakdown.
        totalSales: sales.total_sales,
        quickPurchaseSales: sales.quick_purchase_sales,
        walletPurchaseSales: sales.wallet_purchase_sales,
        dataBundleSales: sales.data_bundle_sales,
        resultCheckerSales: sales.result_checker_sales,

        pendingWithdrawals: pendingW.rows[0].c,
        withdrawalServiceFees: revenue.rows[0].service_fees,
        actualPaystackWithdrawalFees: revenue.rows[0].actual_paystack_fees,
        estimatedPaystackFees: revenue.rows[0].estimated_paystack_fees,
        confirmedWithdrawalProfit: revenue.rows[0].confirmed_net_profit,
        estimatedWithdrawalProfit: revenue.rows[0].estimated_net_profit,
        successfulPayouts: revenue.rows[0].successful_payouts
      }
    });
  } catch (error) {
    console.error('Admin stats:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load stats'
    });
  }
});

// --------------------------------------------------
// DASHBOARD
// --------------------------------------------------

router.get('/dashboard', async (req, res) => {
  try {
    const me = await query(
      'SELECT balance, full_name FROM users WHERE id = $1',
      [req.user.id]
    );

    const users = await query(
      'SELECT COUNT(*)::int AS c FROM users'
    );

    // Sales summary uses the same purchase-only definition
    // as the /stats endpoint.

    const salesSummary = await query(
      PURCHASE_SALES_SUMMARY_SQL
    );

    // Successful service purchases for the Services section.
    // Original transaction created_at is returned unchanged.

    const recentSales = await query(`
      ${PURCHASE_ROWS_CTE}

      SELECT
        id,
        user_id,
        full_name,
        email,
        type,
        title,
        subtitle,
        reference,
        amount,
        status,
        created_at,
        purchase_source,
        purchase_service,
        package_name,
        recipient_phone

      FROM purchase_rows

      WHERE LOWER(COALESCE(status, '')) = 'success'
        AND delivery_confirmed = true
        AND purchase_source IS NOT NULL
        AND purchase_service IS NOT NULL

      ORDER BY created_at DESC
      LIMIT 100
    `);

    // Keep the existing recent transaction activity
    // for the rest of the dashboard.

    const recent = await query(`
      SELECT t.*, u.full_name, u.email
      FROM transactions t
      LEFT JOIN users u ON u.id = t.user_id
      ORDER BY t.created_at DESC
      LIMIT 10
    `);

    // Top products now uses actual successful service purchases.
    // It no longer mixes deposits, withdrawals or adjustments.

    const top = await query(`
      ${PURCHASE_ROWS_CTE}

      SELECT
        package_name AS name,
        COUNT(*)::int AS count,
        COALESCE(SUM(ABS(amount)),0)::float AS total

      FROM purchase_rows

      WHERE LOWER(COALESCE(status, '')) = 'success'
        AND delivery_confirmed = true
        AND purchase_source IS NOT NULL
        AND purchase_service IS NOT NULL

      GROUP BY package_name
      ORDER BY count DESC, total DESC
      LIMIT 5
    `);

    const agents = await query(`
      SELECT
        id, full_name, email, phone, amg_id,
        balance, total_sales, agent_tier,
        role, blocked, created_at
      FROM users
      ORDER BY total_sales DESC NULLS LAST
      LIMIT 50
    `);

    const agentsWithTier = agents.rows.map(a => ({
      id: a.id,
      fullName: a.full_name,
      email: a.email,
      phone: a.phone,
      amgId: a.amg_id,
      balance: Number(a.balance || 0),
      totalSales: Number(a.total_sales || 0),
      tier: tierFromSales(a.total_sales),
      storedTier: a.agent_tier,
      role: a.role,
      blocked: a.blocked,
      createdAt: a.created_at
    }));

    const sales = salesSummary.rows[0];

    return res.json({
      success: true,
      greeting: me.rows[0]?.full_name || 'Admin',
      adminBalance: Number(me.rows[0]?.balance || 0),
      totalUsers: users.rows[0].c,

      // Correct service-only sales total.
      totalSales: sales.total_sales,

      // Full sales breakdown.
      salesSummary: {
        totalSales: sales.total_sales,
        quickPurchaseSales: sales.quick_purchase_sales,
        walletPurchaseSales: sales.wallet_purchase_sales,
        dataBundleSales: sales.data_bundle_sales,
        resultCheckerSales: sales.result_checker_sales
      },

      // Successful service purchase records.
      recentSales: recentSales.rows,

      // Existing dashboard fields retained.
      recentOrders: recent.rows,
      topProducts: top.rows,
      agents: agentsWithTier
    });
  } catch (error) {
    console.error('Dashboard:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Dashboard failed'
    });
  }
});

// --------------------------------------------------
// WITHDRAWAL REVENUE LEDGER
// --------------------------------------------------

router.get('/withdrawal-revenue', async (req, res) => {
  try {
    const summary = await query(`
      SELECT
        COALESCE(SUM(service_fee),0)::float AS service_fees,
        COALESCE(SUM(paystack_fee),0)::float AS paystack_fees,
        COALESCE(SUM(paystack_fee) FILTER (
          WHERE paystack_fee_status = 'confirmed'
        ),0)::float AS actual_paystack_fees,
        COALESCE(SUM(paystack_fee) FILTER (
          WHERE paystack_fee_status <> 'confirmed'
        ),0)::float AS estimated_paystack_fees,
        COALESCE(SUM(net_profit),0)::float AS net_profit,
        COALESCE(SUM(net_profit) FILTER (
          WHERE paystack_fee_status = 'confirmed'
        ),0)::float AS confirmed_net_profit,
        COUNT(*)::int AS successful_payouts,
        COUNT(*) FILTER (
          WHERE paystack_fee_status <> 'confirmed'
        )::int AS estimated_fee_count
      FROM withdrawal_revenue
      WHERE status = 'completed'
    `);

    const entries = await query(`
      SELECT
        r.*,
        u.full_name,
        u.email
      FROM withdrawal_revenue r
      LEFT JOIN users u ON u.id = r.user_id
      ORDER BY r.created_at DESC
      LIMIT 200
    `);

    return res.json({
      success: true,
      summary: summary.rows[0],
      entries: entries.rows
    });
  } catch (error) {
    console.error('Withdrawal revenue:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Could not load withdrawal revenue'
    });
  }
});

// --------------------------------------------------
// --------------------------------------------------
// FINANCE: PURCHASE DETAIL AND CENTRAL LEDGER ACTIVITY
// These endpoints are admin-only (router-level auth + role checks above).
// --------------------------------------------------

router.get('/finance/purchases', async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit || '50', 10) || 50));
    const offset = (page - 1) * limit;
    const status = String(req.query.status || '').trim().toLowerCase().slice(0, 40);
    const search = String(req.query.search || '').trim().slice(0, 120);

    const result = await query(
      `SELECT
         t.id AS transaction_id,
         t.reference,
         CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END AS source_type,
         CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'Wallet Purchase' ELSE 'Quick Purchase' END AS source_channel,
         t.type AS service_type,
         t.title,
         t.subtitle,
         u.full_name AS customer_name,
         u.email AS customer_email,
         ABS(t.amount)::numeric(14,2) AS selling_price,
         t.status AS transaction_status,
         t.created_at,
         COALESCE(NULLIF(p.provider_reference, p.reference), t.provider_reference) AS provider_reference,
         COALESCE(p.payment_status, 'not_applicable') AS payment_status,
         COALESCE(p.status, t.status) AS provider_payment_record_status,
         COALESCE(p.delivery_status,
           CASE WHEN t.status = 'success' THEN 'delivered'
                WHEN t.status = 'refunded' THEN 'refunded'
                ELSE 'unknown' END
         ) AS delivery_status,
         COALESCE(
           p.provider_response->'data'->>'orderStatus',
           p.bundle->'provider'->'data'->>'orderStatus',
           t.provider_response->'data'->>'orderStatus'
         ) AS provider_order_status,
         p.provider_error,
         COALESCE(t.provider_cost, p.provider_cost)::numeric(14,2) AS configured_provider_cost,
         COALESCE(t.actual_provider_cost, p.actual_provider_cost)::numeric(14,2) AS actual_provider_cost,
         COALESCE(t.provider_reported_price, p.provider_reported_price)::numeric(14,2) AS provider_reported_price,
         CASE
           WHEN COALESCE(p.provider_response->'data'->>'balanceBefore', p.bundle->'provider'->'data'->>'balanceBefore') ~ '^-?[0-9]+([.][0-9]+)?
         COALESCE(t.actual_provider_cost_source, p.actual_provider_cost_source) AS actual_provider_cost_source,
         COALESCE(t.actual_provider_cost_confirmed_at, p.actual_provider_cost_confirmed_at) AS actual_provider_cost_confirmed_at,
         p.paystack_fee,
         COALESCE(p.paystack_fee_status, 'not_applicable') AS paystack_fee_status,
         p.paystack_channel,
         CASE
           WHEN t.status = 'success'
             AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
             AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) IS NOT NULL
           THEN ROUND(ABS(t.amount) - COALESCE(t.actual_provider_cost, p.actual_provider_cost), 2)
           ELSE NULL
         END AS realized_gross_margin,
         CASE
           WHEN t.status = 'success'
             AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
             AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) IS NOT NULL
             AND (t.reference LIKE 'AMG-BUY-%' OR p.paystack_fee_status = 'confirmed')
           THEN ROUND(
             ABS(t.amount) - COALESCE(t.actual_provider_cost, p.actual_provider_cost)
             - CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 0 ELSE COALESCE(p.paystack_fee, 0) END,
             2
           )
           ELSE NULL
         END AS realized_net_contribution,
         COUNT(*) OVER()::int AS total_count
       FROM transactions t
       LEFT JOIN pending_payments p ON p.reference = t.reference
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.amount < 0
         AND LOWER(COALESCE(t.type, '')) IN ('data','checker','yello','telecel','at','at_premium')
         AND (
           t.reference LIKE 'AMG-BUY-%'
           OR COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
           OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
         )
         AND ($3 = '' OR LOWER(t.status) = $3 OR LOWER(COALESCE(p.delivery_status,'')) = $3 OR LOWER(COALESCE(p.payment_status,'')) = $3)
         AND (
           $4 = ''
           OR t.reference ILIKE '%' || $4 || '%'
           OR COALESCE(t.subtitle,'') ILIKE '%' || $4 || '%'
           OR COALESCE(u.full_name,'') ILIKE '%' || $4 || '%'
           OR COALESCE(u.email,'') ILIKE '%' || $4 || '%'
           OR COALESCE(p.provider_reference,'') ILIKE '%' || $4 || '%'
         )
       ORDER BY t.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset, status, search]
    );

    return res.json({
      success: true,
      page,
      limit,
      total: result.rows[0]?.total_count || 0,
      purchases: result.rows.map(({ total_count, ...row }) => ({
        ...row,
        selling_price: Number(row.selling_price || 0),
        configured_provider_cost: row.configured_provider_cost === null ? null : Number(row.configured_provider_cost),
        actual_provider_cost: row.actual_provider_cost === null ? null : Number(row.actual_provider_cost),
        provider_reported_price: row.provider_reported_price === null ? null : Number(row.provider_reported_price),
        paystack_fee: row.paystack_fee === null ? null : Number(row.paystack_fee),
        realized_gross_margin: row.realized_gross_margin === null ? null : Number(row.realized_gross_margin),
        realized_net_contribution: row.realized_net_contribution === null ? null : Number(row.realized_net_contribution),
      })),
    });
  } catch (error) {
    console.error('Finance purchase activity:', error.message);
    return res.status(500).json({ success: false, error: 'Could not load purchase finance activity.' });
  }
});

router.get('/finance/ledger', async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit || '100', 10) || 100));
    const offset = (page - 1) * limit;
    const status = String(req.query.status || '').trim().toLowerCase().slice(0, 20);
    const search = String(req.query.search || '').trim().slice(0, 120);

    const result = await query(
      `SELECT
         id, entry_type, category, direction, amount, currency,
         source_type, source_id, reference, description, status,
         metadata, created_by, created_at,
         COUNT(*) OVER()::int AS total_count
       FROM business_ledger_entries
       WHERE ($3 = '' OR LOWER(status) = $3)
         AND (
           $4 = ''
           OR reference ILIKE '%' || $4 || '%'
           OR category ILIKE '%' || $4 || '%'
           OR description ILIKE '%' || $4 || '%'
           OR source_type ILIKE '%' || $4 || '%'
         )
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset, status, search]
    );

    return res.json({
      success: true,
      page,
      limit,
      total: result.rows[0]?.total_count || 0,
      entries: result.rows.map(({ total_count, ...row }) => ({
        ...row,
        amount: Number(row.amount || 0),
      })),
    });
  } catch (error) {
    console.error('Finance ledger activity:', error.message);
    return res.status(500).json({ success: false, error: 'Could not load business ledger activity.' });
  }
});

// CENTRAL FINANCE RECONCILIATION
// Book balances are based on recorded data. They are not external bank
// statement balances; customer wallets are liabilities, not revenue.
// --------------------------------------------------

router.get('/finance/reconciliation', async (req, res) => {
  try {
    const [wallet, walletFunding, payments, withdrawals, purchases, pendingPurchases, businessExpenses, ledgerFees, ledger, cashAccounts] =
      await Promise.all([
        query(`
          SELECT COUNT(*)::int AS customer_count,
                 COALESCE(SUM(balance),0)::numeric(14,2) AS customer_wallet_liability
          FROM users
        `),

        query(`
          SELECT
            (SELECT COUNT(*)::int FROM pending_payments
             WHERE LOWER(COALESCE(service,'')) = 'wallet'
               AND payment_status = 'paid') AS verified_wallet_topups,
            (SELECT COALESCE(SUM(amount),0)::numeric(14,2) FROM pending_payments
             WHERE LOWER(COALESCE(service,'')) = 'wallet'
               AND payment_status = 'paid') AS verified_wallet_topup_amount,
            (SELECT COUNT(*)::int FROM transactions
             WHERE type = 'deposit' AND status IN ('success','completed')) AS recorded_wallet_deposits,
            (SELECT COALESCE(SUM(amount),0)::numeric(14,2) FROM transactions
             WHERE type = 'deposit' AND status IN ('success','completed')) AS recorded_wallet_deposit_amount
        `),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE payment_status = 'paid')::int AS verified_payments,
            COALESCE(SUM(amount) FILTER (WHERE payment_status = 'paid'),0)::numeric(14,2) AS verified_payment_volume,
            COUNT(*) FILTER (WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed')::int AS payments_with_confirmed_fee,
            COUNT(*) FILTER (WHERE payment_status = 'paid' AND COALESCE(paystack_fee_status, 'unknown') <> 'confirmed')::int AS payments_missing_confirmed_fee,
            COALESCE(SUM(paystack_fee) FILTER (WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed'),0)::numeric(14,2) AS actual_payment_fees,
            COALESCE(SUM(amount * $1::numeric) FILTER (WHERE payment_status = 'paid'),0)::numeric(14,2) AS estimated_payment_fees_at_configured_rate
          FROM pending_payments
        `, [AMG_PAYMENT_FEE_ESTIMATE_RATE]),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE t.status IN ('pending','processing','payout_failed'))::int AS outstanding_withdrawals,
            COALESCE(SUM(COALESCE(t.withdrawal_total_debit, ABS(t.amount) + COALESCE(t.withdrawal_fee,0))) FILTER (WHERE t.status IN ('pending','processing','payout_failed')),0)::numeric(14,2) AS customer_funds_held_for_withdrawals,
            COUNT(*) FILTER (WHERE t.status = 'completed')::int AS completed_withdrawal_transactions,
            COALESCE(SUM(ABS(t.amount)) FILTER (WHERE t.status = 'completed'),0)::numeric(14,2) AS completed_withdrawal_transaction_principal,
            COUNT(*) FILTER (WHERE t.status = 'completed' AND r.transaction_id IS NULL)::int AS completed_withdrawals_missing_revenue_record,
            COALESCE(SUM(ABS(t.amount)) FILTER (WHERE t.status = 'completed' AND r.transaction_id IS NULL),0)::numeric(14,2) AS completed_withdrawal_principal_missing_revenue_record,
            COALESCE(SUM(r.withdrawal_amount),0)::numeric(14,2) AS completed_withdrawal_principal,
            COALESCE(SUM(r.service_fee),0)::numeric(14,2) AS completed_amg_service_fees,
            COALESCE(SUM(t.payout_fee) FILTER (WHERE t.payout_fee_status = 'confirmed'),0)::numeric(14,2) AS actual_paystack_transfer_fees,
            COALESCE(SUM(r.paystack_fee) FILTER (WHERE r.status = 'completed' AND r.paystack_fee_status <> 'confirmed'),0)::numeric(14,2) AS estimated_paystack_transfer_fees,
            COUNT(*) FILTER (WHERE r.transaction_id IS NOT NULL AND r.paystack_fee_status <> 'confirmed')::int AS completed_payouts_with_estimated_fee,
            COUNT(*) FILTER (WHERE t.payout_reference IS NOT NULL AND COALESCE(t.payout_fee_status, 'unknown') <> 'confirmed')::int AS payout_attempts_without_confirmed_fee
          FROM transactions t
          LEFT JOIN withdrawal_revenue r
            ON r.transaction_id = t.id AND r.status = 'completed'
          WHERE t.type IN ('withdraw','withdrawal')
        `),

        query(`
          WITH successful_purchases AS (
            SELECT t.id, t.reference, ABS(t.amount)::numeric(14,2) AS sale_amount,
              COALESCE(t.provider_cost, p.provider_cost, 0)::numeric(14,2) AS configured_provider_cost,
              COALESCE(t.actual_provider_cost, p.actual_provider_cost)::numeric(14,2) AS actual_provider_cost,
              COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') AS actual_provider_cost_status,
              CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END AS source_type,
              CASE WHEN LOWER(COALESCE(t.type,'')) IN ('data','yello','telecel','at','at_premium') THEN 'data_sale' ELSE 'checker_sale' END AS category
            FROM transactions t
            LEFT JOIN pending_payments p ON p.reference = t.reference
            WHERE LOWER(COALESCE(t.status,'')) = 'success' AND t.amount < 0
              AND (t.reference LIKE 'AMG-BUY-%' OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%' OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
              AND (
                t.reference LIKE 'AMG-BUY-%'
                OR (
                  p.payment_status = 'paid'
                  AND (
                    p.status IN ('delivered','done')
                    OR p.delivery_status = 'delivered'
                  )
                )
              )
          )
          SELECT COUNT(*)::int AS successful_delivered_purchases,
            COALESCE(SUM(s.sale_amount),0)::numeric(14,2) AS delivered_sales,
            COUNT(*) FILTER (WHERE e.id IS NULL)::int AS purchases_missing_revenue_entry,
            COALESCE(SUM(s.sale_amount) FILTER (WHERE e.id IS NULL),0)::numeric(14,2) AS sales_missing_revenue_entry,
            COUNT(*) FILTER (
              WHERE COALESCE(s.actual_provider_cost_status, 'unknown') <> 'confirmed'
                 OR s.actual_provider_cost IS NULL
            )::int AS delivered_purchases_missing_actual_provider_cost,
            COALESCE(SUM(s.actual_provider_cost),0)::numeric(14,2) AS delivered_actual_provider_cost,
            COALESCE(SUM(s.sale_amount) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND s.actual_provider_cost IS NOT NULL
            ),0)::numeric(14,2) AS sales_with_confirmed_actual_provider_cost,
            COALESCE(SUM(s.sale_amount - s.actual_provider_cost) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND s.actual_provider_cost IS NOT NULL
            ),0)::numeric(14,2) AS actual_gross_margin_with_confirmed_cost,
            COUNT(*) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND ec.id IS NULL
            )::int AS purchases_missing_provider_cost_ledger_entry,
            COALESCE(SUM(s.actual_provider_cost) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND ec.id IS NULL
            ),0)::numeric(14,2) AS actual_provider_cost_missing_ledger_amount
          FROM successful_purchases s
          LEFT JOIN business_ledger_entries e
            ON e.source_type = s.source_type AND e.source_id = s.id
           AND e.entry_type = 'revenue' AND e.category = s.category AND e.status = 'posted'
          LEFT JOIN business_ledger_entries ec
            ON ec.source_type = s.source_type AND ec.source_id = s.id
           AND ec.entry_type = 'provider_cost'
           AND ec.category = 'datamart_provider_cost'
           AND ec.status = 'posted'
        `),

        query(`
          SELECT
            COUNT(*)::int AS unresolved_paid_purchase_count,
            COALESCE(SUM(ABS(t.amount)),0)::numeric(14,2) AS customer_amount_awaiting_delivery,
            COUNT(*) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
            )::int AS unresolved_orders_with_confirmed_provider_debit,
            COALESCE(SUM(COALESCE(t.actual_provider_cost, p.actual_provider_cost)) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
            ),0)::numeric(14,2) AS confirmed_provider_debits_awaiting_delivery,
            COUNT(*) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') <> 'confirmed'
            )::int AS unresolved_orders_missing_actual_cost_evidence
          FROM transactions t
          LEFT JOIN pending_payments p ON p.reference = t.reference
          WHERE t.amount < 0
            AND (
              t.reference LIKE 'AMG-BUY-%'
              OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
              OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
            )
            AND (
              (t.reference LIKE 'AMG-BUY-%' AND t.status IN ('pending','processing'))
              OR (
                p.reference IS NOT NULL
                AND p.payment_status = 'paid'
                AND NOT (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
              )
            )
        `),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_expense_count,
            COALESCE(SUM(amount) FILTER (WHERE status = 'paid'),0)::numeric(14,2) AS paid_expense_total,
            COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_expense_count,
            COALESCE(SUM(amount) FILTER (WHERE status = 'pending'),0)::numeric(14,2) AS pending_expense_total,
            COUNT(*) FILTER (WHERE status = 'paid' AND cash_account_id IS NULL)::int AS paid_expenses_without_cash_account
          FROM business_expenses
        `),

        query(`
          SELECT
            COALESCE((SELECT SUM(service_fee) FROM withdrawal_revenue WHERE status = 'completed'),0)::numeric(14,2) AS withdrawal_service_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'withdrawal' AND entry_type = 'revenue' AND category = 'withdrawal_service_fee' AND status = 'posted'),0)::numeric(14,2) AS withdrawal_service_fees_posted,
            COALESCE((SELECT SUM(payout_fee) FROM transactions WHERE payout_fee_status = 'confirmed'),0)::numeric(14,2) AS payout_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'withdrawal_payout' AND entry_type = 'expense' AND category = 'paystack_withdrawal_transfer_fee' AND status = 'posted'),0)::numeric(14,2) AS payout_fees_posted,
            COALESCE((SELECT SUM(paystack_fee) FROM pending_payments WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed'),0)::numeric(14,2) AS payment_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'paystack_payment' AND entry_type = 'expense' AND category = 'paystack_payment_processing_fee' AND status = 'posted'),0)::numeric(14,2) AS payment_fees_posted
        `),

        query(`
          SELECT
            COALESCE(SUM(amount) FILTER (WHERE direction = 'credit' AND status = 'posted'),0)::numeric(14,2) AS posted_ledger_credits,
            COALESCE(SUM(amount) FILTER (WHERE direction = 'debit' AND status = 'posted'),0)::numeric(14,2) AS posted_ledger_debits,
            COALESCE(SUM(amount) FILTER (WHERE entry_type = 'revenue' AND status = 'posted'),0)::numeric(14,2) AS posted_revenue,
            COALESCE(SUM(amount) FILTER (WHERE entry_type IN ('expense','provider_cost') AND status = 'posted'),0)::numeric(14,2) AS posted_costs_and_expenses,
            COUNT(*) FILTER (WHERE status = 'posted' AND cash_account_id IS NULL)::int AS posted_entries_not_assigned_to_cash_account
          FROM business_ledger_entries
        `),

        query(`
          SELECT a.id, a.account_name, a.account_type, a.provider, a.currency,
            a.opening_balance::numeric(14,2) AS opening_balance,
            (a.opening_balance
              + COALESCE((SELECT SUM(m.amount) FROM business_cash_movements m WHERE m.to_account_id = a.id AND m.status = 'completed'),0)
              - COALESCE((SELECT SUM(m.amount) FROM business_cash_movements m WHERE m.from_account_id = a.id AND m.status = 'completed'),0)
              - COALESCE((
                  SELECT SUM(e.amount)
                  FROM business_expenses e
                  WHERE e.cash_account_id = a.id
                    AND e.status = 'paid'
                    AND NOT EXISTS (
                      SELECT 1
                      FROM business_ledger_entries le
                      WHERE le.source_type = 'business_expense'
                        AND le.source_id = e.id
                        AND le.entry_type = 'expense'
                        AND le.status = 'posted'
                    )
                ),0)
              + COALESCE((SELECT SUM(CASE WHEN l.direction = 'credit' THEN l.amount ELSE -l.amount END) FROM business_ledger_entries l WHERE l.cash_account_id = a.id AND l.status = 'posted'),0)
            )::numeric(14,2) AS book_balance
          FROM business_cash_accounts a WHERE a.active = true ORDER BY a.account_name
        `)
      ]);

    let livePaystackBalance = {
      available: false,
      currency: 'GHS',
      error: 'Live Paystack balance is unavailable.',
    };

    try {
      const balance = await paystackGetBalance('GHS');
      const paystackBookAccount = cashAccounts.rows.find(account =>
        String(account.provider || '').toLowerCase().includes('paystack') ||
        String(account.account_name || '').toLowerCase().includes('paystack')
      );

      livePaystackBalance = {
        available: true,
        currency: 'GHS',
        availableBalance: balance.balanceGHS,
        bookBalance: paystackBookAccount
          ? Number(paystackBookAccount.book_balance)
          : null,
        varianceVsBookBalance: paystackBookAccount
          ? Number((balance.balanceGHS - Number(paystackBookAccount.book_balance)).toFixed(2))
          : null,
        matchedCashAccountId: paystackBookAccount?.id || null,
        note: 'Live available merchant balance from Paystack. A difference from the book balance means cash movements/opening balances need reconciliation.',
      };
    } catch (balanceError) {
      console.error('Live Paystack balance lookup failed:', balanceError.message);
      livePaystackBalance.error = 'Could not retrieve the live Paystack merchant balance.';
    }

    return res.json({
      success: true, currency: 'GHS', asOf: new Date().toISOString(),
      livePaystackBalance,
      customerWallets: wallet.rows[0],
      walletFundingReconciliation: {
        ...walletFunding.rows[0],
        amountVariance: Number(walletFunding.rows[0].verified_wallet_topup_amount || 0) -
          Number(walletFunding.rows[0].recorded_wallet_deposit_amount || 0),
        countVariance: Number(walletFunding.rows[0].verified_wallet_topups || 0) -
          Number(walletFunding.rows[0].recorded_wallet_deposits || 0),
      },
      paystackCollections: {
        ...payments.rows[0],
        configuredFeeEstimateRate: AMG_PAYMENT_FEE_ESTIMATE_RATE,
        feeVariance: Number(payments.rows[0].actual_payment_fees || 0) - Number(payments.rows[0].estimated_payment_fees_at_configured_rate || 0),
        feeNote: 'The 2% rate is AMG’s planning estimate only. Actual fees are taken from each Paystack verification response.'
      },
      withdrawals: withdrawals.rows[0],
      servicePurchases: purchases.rows[0],
      pendingPurchases: pendingPurchases.rows[0],
      businessExpenses: businessExpenses.rows[0],
      businessLedger: ledger.rows[0],
      revenueAndFeeLedgerReconciliation: {
        ...ledgerFees.rows[0],
        withdrawalServiceFeeVariance: Number(ledgerFees.rows[0].withdrawal_service_fees_expected || 0) -
          Number(ledgerFees.rows[0].withdrawal_service_fees_posted || 0),
        payoutFeeVariance: Number(ledgerFees.rows[0].payout_fees_expected || 0) -
          Number(ledgerFees.rows[0].payout_fees_posted || 0),
        paymentFeeVariance: Number(ledgerFees.rows[0].payment_fees_expected || 0) -
          Number(ledgerFees.rows[0].payment_fees_posted || 0),
      },
      cashAccounts: cashAccounts.rows,
      cashNote: 'Cash-account book balances use recorded opening balances, completed internal cash movements, paid expenses not already posted to the ledger, and assigned posted ledger entries. They are not live bank or provider balances. Business expenses are shown separately because their integration into the P&L ledger must be reconciled before combining totals.'
    });
  } catch (error) {
    console.error('Finance reconciliation:', error.message);
    return res.status(500).json({ success: false, error: 'Could not build the finance reconciliation report.' });
  }
});

// --------------------------------------------------
// IDEMPOTENT BACKFILL FOR DELIVERED SERVICE PURCHASES
// --------------------------------------------------

router.post('/finance/reconcile/purchase-ledger', async (req, res) => {
  const requestedLimit = Number(req.body?.limit || 250);
  const limit = Number.isFinite(requestedLimit) ? Math.min(500, Math.max(1, Math.floor(requestedLimit))) : 250;
  const confirm = req.body?.confirm === true;

  try {
    const result = await withTransaction(async client => {
      const missing = await client.query(`
        SELECT t.id, t.user_id, t.type, t.title, t.subtitle, t.reference,
          t.amount, t.provider_cost, t.actual_provider_cost, t.actual_provider_cost_status, t.purchase_network,
          p.network AS pending_network, p.provider_cost AS pending_provider_cost, p.actual_provider_cost AS pending_actual_provider_cost, p.actual_provider_cost_status AS pending_actual_provider_cost_status, p.bundle
        FROM transactions t
        LEFT JOIN pending_payments p ON p.reference = t.reference
        WHERE LOWER(COALESCE(t.status,'')) = 'success' AND t.amount < 0
          AND (t.reference LIKE 'AMG-BUY-%' OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%' OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
          AND (
            t.reference LIKE 'AMG-BUY-%'
            OR (
              p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
            )
          )
          AND (
            NOT EXISTS (
              SELECT 1 FROM business_ledger_entries e
              WHERE e.source_type = CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
                AND e.source_id = t.id AND e.entry_type = 'revenue'
                AND e.category = CASE WHEN LOWER(COALESCE(t.type,'')) IN ('data','yello','telecel','at','at_premium') THEN 'data_sale' ELSE 'checker_sale' END
                AND e.status = 'posted'
            )
            OR (
              COALESCE(t.actual_provider_cost, p.actual_provider_cost, 0) > 0 AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') = 'confirmed'
              AND NOT EXISTS (
                SELECT 1 FROM business_ledger_entries ec
                WHERE ec.source_type = CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
                  AND ec.source_id = t.id
                  AND ec.entry_type = 'provider_cost'
                  AND ec.category = 'datamart_provider_cost'
                  AND ec.status = 'posted'
              )
            )
          )
        ORDER BY t.created_at ASC LIMIT $1 FOR UPDATE OF t SKIP LOCKED
      `, [limit]);

      if (!confirm) {
        return {
          dryRun: true,
          scanned: missing.rows.length,
          posted: 0,
          limit,
          candidates: missing.rows.map(row => ({
            transactionId: row.id,
            reference: row.reference,
            service: ['data','yello','telecel','at','at_premium'].includes(
              String(row.type || '').toLowerCase()
            ) ? 'data' : 'checker',
            amount: Math.abs(Number(row.amount)),
            providerCost: row.actual_provider_cost !== null && row.actual_provider_cost !== undefined
              ? Number(row.actual_provider_cost)
              : Number(row.pending_actual_provider_cost || 0),
            configuredProviderCost: row.provider_cost !== null && row.provider_cost !== undefined
              ? Number(row.provider_cost)
              : Number(row.pending_provider_cost || 0),
          })),
        };
      }

      let posted = 0;
      for (const row of missing.rows) {
        const type = String(row.type || '').toLowerCase();
        const service = ['data','yello','telecel','at','at_premium'].includes(type) ? 'data' : 'checker';
        const bundle = row.bundle && typeof row.bundle === 'object' ? row.bundle : {};
        const checkerType = /BECE/i.test(String(row.title || bundle.checkerType || '')) ? 'BECE' : service === 'checker' ? 'WAEC' : null;
        const subtitle = String(row.subtitle || '');
        const phone = subtitle.includes('| To ') ? subtitle.split('| To ').pop().trim() : subtitle.replace(/^To\\s+/i, '').trim();
        const transactionCostStatus = String(row.actual_provider_cost_status || '');
        const providerCostStatus = transactionCostStatus === 'confirmed'
          ? transactionCostStatus
          : String(row.pending_actual_provider_cost_status || transactionCostStatus || 'unknown');
        const providerCost = providerCostStatus === 'confirmed'
          ? (row.actual_provider_cost !== null && row.actual_provider_cost !== undefined
              ? Number(row.actual_provider_cost)
              : Number(row.pending_actual_provider_cost || 0))
          : 0;

        await recordBusinessPurchaseLedger(client, {
          transactionId: row.id, reference: row.reference, userId: row.user_id, service,
          sellingPrice: Math.abs(Number(row.amount)), providerCost,
          network: row.purchase_network || row.pending_network || bundle.network || null,
          checkerType, phone: phone || null,
          sourceType: String(row.reference || '').startsWith('AMG-BUY-') ? 'wallet_purchase' : 'quick_purchase'
        });
        posted += 1;
      }
      return { scanned: missing.rows.length, posted, limit };
    });

    return res.json({
      success: true,
      message: confirm
        ? 'Delivered purchase ledger reconciliation completed.'
        : 'Preview only. Send confirm: true after reviewing the candidate list to post these entries.',
      ...result,
    });
  } catch (error) {
    console.error('Purchase ledger reconciliation:', error.message);
    return res.status(500).json({ success: false, error: 'Could not reconcile delivered purchases into the business ledger.' });
  }
});

// --------------------------------------------------
// PRICES
// --------------------------------------------------

router.get('/prices', async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM service_prices ORDER BY service, bundle_name'
    );

    return res.json({
      success: true,
      prices: result.rows
    });
  } catch (error) {
    console.error('Prices:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load prices'
    });
  }
});

router.post('/prices', async (req, res) => {
  try {
    const { id, agentPrice, quickPrice } = req.body || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        error: 'id required'
      });
    }

    const agent = money(agentPrice);
    const quick = money(quickPrice);

    if (
      !Number.isFinite(agent) || agent < 0 ||
      !Number.isFinite(quick) || quick < 0
    ) {
      return res.status(400).json({
        success: false,
        error: 'Invalid price'
      });
    }

    const result = await query(
      `UPDATE service_prices
       SET agent_price = $1,
           quick_price = $2,
           updated_at = NOW()
       WHERE id = $3
       RETURNING id`,
      [agent, quick, id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Price record not found'
      });
    }

    return res.json({
      success: true,
      message: 'Price updated'
    });
  } catch (error) {
    console.error('Update price:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Price update failed'
    });
  }
});

// --------------------------------------------------
// USERS
// --------------------------------------------------

router.get('/users', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();

    let result;

    if (search) {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         WHERE email ILIKE $1
            OR full_name ILIKE $1
            OR phone ILIKE $1
            OR amg_id ILIKE $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [`%${search}%`]
      );
    } else {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         ORDER BY created_at DESC
         LIMIT 100`
      );
    }

    const users = result.rows.map(u => ({
      id: u.id,
      fullName: u.full_name,
      email: u.email,
      phone: u.phone,
      amgId: u.amg_id,
      balance: Number(u.balance || 0),
      role: u.role,
      blocked: u.blocked,
      createdAt: u.created_at
    }));

    return res.json({
      success: true,
      users
    });
  } catch (error) {
    console.error('Users:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load users'
    });
  }
});

// --------------------------------------------------
// TRANSACTIONS
// --------------------------------------------------

router.get('/transactions', async (req, res) => {
  try {
    const requestedLimit = parseInt(
      req.query.limit || 100,
      10
    );

    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 200)
      : 100;

    const status = String(req.query.status || '').trim();

    let result;

    if (status) {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.status = $1
         ORDER BY t.created_at DESC
         LIMIT $2`,
        [status, limit]
      );
    } else {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         ORDER BY t.created_at DESC
         LIMIT $1`,
        [limit]
      );
    }

    return res.json({
      success: true,
      transactions: result.rows
    });
  } catch (error) {
    console.error('Transactions:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load transactions'
    });
  }
});

// --------------------------------------------------
// WITHDRAWAL LIST
// --------------------------------------------------

router.get('/withdrawals', async (req, res) => {
  try {
    const result = await query(`
      SELECT
        t.*,
        u.full_name,
        u.email,
        u.phone AS customer_phone
      FROM transactions t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.type IN ('withdraw','withdrawal')
      ORDER BY t.created_at DESC
      LIMIT 200
    `);

    return res.json({
      success: true,
      withdrawals: result.rows
    });
  } catch (error) {
    console.error('Withdrawals:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load withdrawals'
    });
  }
});

// --------------------------------------------------
// APPROVE WITHDRAWAL
// Check Paystack balance BEFORE claiming the withdrawal.
// --------------------------------------------------

router.post('/withdraw/:id/approve', async (req, res) => {
  let withdrawal;

  try {
    const lookup = await query(
      `SELECT
        t.*,
        u.full_name,
        u.email
       FROM transactions t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.id = $1
         AND t.type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!lookup.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const candidate = lookup.rows[0];

    if (candidate.status !== 'pending') {
      return res.status(400).json({
        success: false,
        error: `Withdrawal cannot be approved. Current status: ${candidate.status}`
      });
    }

    const phone = extractPhone(candidate.subtitle);

    if (!phone || !candidate.withdrawal_network) {
      return res.status(400).json({
        success: false,
        error: 'Withdrawal has no valid saved MoMo number or network.'
      });
    }

    const amount = money(
      Math.abs(Number(candidate.amount))
    );

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid withdrawal amount'
      });
    }

    // PAYSTACK BALANCE DIAGNOSTIC.
    // This check happens before the withdrawal is claimed.

    let balanceCheck;

    try {
      balanceCheck = await paystackCheckTransferBalance({
        amountGHS: amount,
        estimatedFeeGHS: ESTIMATED_PAYSTACK_TRANSFER_FEE
      });

      console.log('AMG PAYSTACK BALANCE DIAGNOSTIC:', {
        withdrawalId: candidate.id,
        currency: balanceCheck.currency,
        availableBalanceGHS: balanceCheck.availableBalanceGHS,
        payoutAmountGHS: balanceCheck.payoutAmountGHS,
        estimatedFeeGHS: balanceCheck.estimatedFeeGHS,
        requiredBalanceGHS: balanceCheck.requiredBalanceGHS,
        shortfallGHS: balanceCheck.shortfallGHS,
        sufficient: balanceCheck.sufficient
      });

    } catch (balanceError) {
      console.error(
        'Paystack balance check failed:',
        balanceError.message
      );

      return res.status(503).json({
        success: false,
        error: 'Could not verify AMG Paystack balance. Withdrawal remains pending.',
        diagnostic: balanceError.message
      });
    }

    if (!balanceCheck || balanceCheck.sufficient !== true) {
      return res.status(409).json({
        success: false,
        error: 'Insufficient Paystack merchant balance.',
        status: 'pending',
        availableBalance: balanceCheck?.availableBalanceGHS ?? null,
        payoutAmount: amount,
        estimatedTransferFee: ESTIMATED_PAYSTACK_TRANSFER_FEE,
        requiredBalance: balanceCheck?.requiredBalanceGHS ?? null,
        shortfall: balanceCheck?.shortfallGHS ?? null,
        currency: balanceCheck?.currency ?? 'GHS'
      });
    }

    // Claim the withdrawal only after the balance check.

    withdrawal = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          t.*,
          u.full_name,
          u.email
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.id = $1
           AND t.type IN ('withdraw','withdrawal')
         FOR UPDATE OF t`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = result.rows[0];

      if (txn.status !== 'pending') {
        const error = new Error(
          `Withdrawal is no longer pending. Current status: ${txn.status}`
        );
        error.status = 409;
        throw error;
      }

      const payoutReference =
        txn.payout_reference ||
        `amg-payout-${crypto.randomUUID()}`;

      await client.query(
        `UPDATE transactions
         SET status = 'processing',
             payout_reference = $1,
             processed_by = $2,
             processed_at = NOW(),
             admin_note = 'Admin approved after Paystack balance check. Preparing payout.'
         WHERE id = $3`,
        [payoutReference, req.user.id, txn.id]
      );

      return {
        ...txn,
        phone: extractPhone(txn.subtitle),
        amount: money(Math.abs(Number(txn.amount))),
        payout_reference: payoutReference
      };
    });

  } catch (error) {
    return routeError(
      res,
      error,
      'Could not prepare withdrawal approval'
    );
  }

  // From this point, we distinguish between:
  // A. No transfer request was submitted.
  // B. A transfer request was submitted and its result may be uncertain.

  let transferRequestStarted = false;

  try {
    const recipient = await paystackCreateMomoRecipient({
      name: withdrawal.full_name || 'AMG Customer',
      phone: withdrawal.phone,
      network: withdrawal.withdrawal_network,
      email: withdrawal.email
    });

    if (!recipient?.recipientCode) {
      throw new Error(
        'Paystack did not return a valid Mobile Money recipient code.'
      );
    }

    await query(
      `UPDATE transactions
       SET payout_recipient_code = $1
       WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
      [
        recipient.recipientCode,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    // Set this BEFORE calling Paystack.
    // If the request times out, the result is uncertain.

    transferRequestStarted = true;

    const transfer = await paystackTransfer({
      amountGHS: withdrawal.amount,
      recipientCode: recipient.recipientCode,
      reference: withdrawal.payout_reference,
      reason: `AMG withdrawal ${withdrawal.reference || withdrawal.id}`
    });

    const transferIdentityError = validatePaystackPayoutIdentity(
      transfer,
      withdrawal
    );

    if (transferIdentityError) {
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack returned a payout with mismatched identity: ${transferIdentityError} Verify the saved reference before taking further action.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: 'Paystack returned payout details that do not match this withdrawal. The withdrawal remains processing and has not been marked completed or refunded.',
        status: 'processing',
        payoutReference: withdrawal.payout_reference
      });
    }

    const transferStatus = normalizePaystackStatus(
      transfer.transferStatus
    );

    if (transfer.transferCode) {
      await query(
        `UPDATE transactions
         SET payout_transfer_code = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          transfer.transferCode,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );
    }

    if (transferStatus === 'otp') {
      if (!transfer.transferCode) {
        await query(
          `UPDATE transactions
           SET admin_note = $1
           WHERE id = $2
             AND status = 'processing'
             AND payout_reference = $3`,
          [
            'Paystack requires OTP, but no transfer code was returned. Verify the existing payout before taking further action.',
            withdrawal.id,
            withdrawal.payout_reference
          ]
        );

        return res.status(502).json({
          success: false,
          message: 'Paystack requires OTP but did not return a transfer code. Verify this payout before retrying.',
          status: 'processing',
          payoutReference: withdrawal.payout_reference
        });
      }

      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack requires OTP confirmation.'
         WHERE id = $1
           AND status = 'processing'
           AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack requires OTP confirmation.',
        status: 'otp_required',
        payoutReference: withdrawal.payout_reference
      });
    }

    // The transfer initiation response is not the final settlement record.
    // Verify the saved reference before marking it completed or failed, and
    // use this response for the provider-reported fee.
    const verifiedPayout = await paystackVerifyTransfer(
      withdrawal.payout_reference
    );

    const verifiedIdentityError = validatePaystackPayoutIdentity(
      verifiedPayout,
      withdrawal
    );

    if (verifiedIdentityError) {
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack verify-transfer identity mismatch: ${verifiedIdentityError} Keep this withdrawal in processing and reconcile the saved reference.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: 'Paystack verification did not match this withdrawal. It remains processing and has not been completed or refunded.',
        status: 'processing',
        payoutReference: withdrawal.payout_reference
      });
    }

    await recordVerifiedPayoutFee(withdrawal, verifiedPayout);

    const verifiedStatus = normalizePaystackStatus(
      verifiedPayout.transferStatus
    );

    if (verifiedStatus === 'otp') {
      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack requires OTP confirmation after transfer verification.'
         WHERE id = $1
           AND status = 'processing'
           AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack requires OTP confirmation.',
        status: 'otp_required',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (verifiedStatus === 'success') {
      await completeWithdrawal(
        withdrawal,
        'Paystack verify-transfer confirmed successful payout.',
        verifiedPayout
      );

      return res.json({
        success: true,
        message: 'Paystack verified the successful withdrawal payout.',
        status: 'completed',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (isFailedPayout(verifiedStatus)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack verify-transfer confirmed ${verifiedStatus}. Review before refunding.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: `Paystack verified ${verifiedStatus}. Review the payout before refunding.`,
        status: 'payout_failed',
        payoutReference: withdrawal.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
      [
        `Paystack verify-transfer status: ${verifiedStatus || 'unknown'}. Awaiting final confirmation.`,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'Payout submitted. Awaiting Paystack confirmation.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });

  } catch (error) {
    console.error('Paystack payout error:', error.message);

    // If paystackTransfer() was never called, no payout was submitted.
    // It is safe to restore the withdrawal to pending.

    if (!transferRequestStarted) {
      try {
        const restored = await restoreUnsubmittedWithdrawal(
          withdrawal
        );

        if (restored.rowCount === 1) {
          return res.status(502).json({
            success: false,
            message: 'Paystack recipient preparation failed. No payout transfer was submitted. The withdrawal has been restored to pending.',
            status: 'pending'
          });
        }

        return res.status(409).json({
          success: false,
          message: 'No transfer request was submitted, but the withdrawal could not be safely restored. Check its current status before taking action.',
          status: 'processing'
        });

      } catch (restoreError) {
        console.error(
          'Could not restore unsubmitted withdrawal:',
          restoreError.message
        );

        return res.status(502).json({
          success: false,
          message: 'No transfer request was submitted, but the database could not restore the withdrawal. Check its status before taking action.',
          status: 'processing'
        });
      }
    }

    // Once the transfer request has started, never reset to pending.
    // The transfer may have reached Paystack even if the request timed out.

    await query(
      `UPDATE transactions
       SET admin_note = 'Payout result is uncertain. Verify the existing Paystack reference before taking further action.'
       WHERE id = $1
         AND status = 'processing'
         AND payout_reference = $2`,
      [withdrawal.id, withdrawal.payout_reference]
    ).catch(updateError => {
      console.error(
        'Could not save payout note:',
        updateError.message
      );
    });

    return res.status(502).json({
      success: false,
      message: 'Payout result is uncertain. Do not approve again. Use Verify Payout.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });
  }
});

// --------------------------------------------------
// FINALIZE PAYSTACK OTP TRANSFER
// --------------------------------------------------

router.post('/withdraw/:id/finalize', async (req, res) => {
  const otp = String(req.body?.otp || '').trim();

  if (!/^\d{4,8}$/.test(otp)) {
    return res.status(400).json({
      success: false,
      error: 'Enter a valid Paystack OTP.'
    });
  }

  let txn;

  try {
    txn = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          id,
          status,
          payout_reference,
          payout_transfer_code,
          admin_note,
          amount
         FROM transactions
         WHERE id = $1
           AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found.');
        error.status = 404;
        throw error;
      }

      const row = result.rows[0];

      if (
        row.status !== 'processing' ||
        !row.payout_reference ||
        !row.payout_transfer_code
      ) {
        const error = new Error(
          'This withdrawal does not have a valid OTP-required Paystack transfer.'
        );
        error.status = 400;
        throw error;
      }

      const note = String(row.admin_note || '');

      // Never resubmit an OTP when a previous submission may
      // still be processing or has an uncertain result.

      if (
        note.includes('OTP finalization is currently being submitted') ||
        note.includes('OTP submitted.') ||
        note.includes('OTP submission result is uncertain')
      ) {
        const error = new Error(
          'An OTP submission has already been attempted. Verify the existing payout before attempting anything else.'
        );
        error.status = 409;
        throw error;
      }

      await client.query(
        `UPDATE transactions
         SET admin_note = 'OTP finalization is currently being submitted. Verify payout before retrying.'
         WHERE id = $1`,
        [row.id]
      );

      return row;
    });
  } catch (error) {
    return routeError(
      res,
      error,
      'Could not prepare OTP finalization.'
    );
  }

  try {
    await paystackFinalizeTransfer({
      transferCode: txn.payout_transfer_code,
      otp
    });

    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const identityError = validatePaystackPayoutIdentity(verified, txn);
    if (identityError) {
      // Preserve the no-resubmit guard, but clear the temporary "submitting"
      // marker so a later verify-only attempt can re-check the saved payout.
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status = 'processing'`,
        [
          `OTP submission result is uncertain. Paystack verification identity mismatch: ${identityError} Do not resubmit the OTP; verify the saved payout again.`,
          txn.id,
          txn.payout_reference
        ]
      ).catch(updateError => {
        console.error('Could not save OTP verification mismatch:', updateError.message);
      });

      return res.status(502).json({
        success: false,
        error: `Paystack payout verification did not match this withdrawal: ${identityError}`,
        status: 'processing',
        payoutReference: txn.payout_reference
      });
    }

    await recordVerifiedPayoutFee(txn, verified);

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await completeWithdrawal(
        txn,
        'Paystack verification confirmed successful payout after OTP finalization.',
        verified
      );

      return res.json({
        success: true,
        message: 'OTP accepted and Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status = 'processing'`,
        [
          `Paystack verification after OTP returned: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
         AND payout_reference = $3
         AND status = 'processing'`,
      [
        `OTP submitted. Paystack status: ${status}. Verify the existing payout before any further OTP attempt.`,
        txn.id,
        txn.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'OTP submitted. Paystack has not confirmed a final result yet. Verify the payout before attempting anything else.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('OTP finalization error:', error.message);

    await query(
      `UPDATE transactions
       SET admin_note = 'OTP submission result is uncertain. Verify Paystack before retrying.'
       WHERE id = $1
         AND payout_reference = $2
         AND status = 'processing'`,
      [txn.id, txn.payout_reference]
    ).catch(updateError => {
      console.error(
        'Could not save OTP note:',
        updateError.message
      );
    });

    return res.status(502).json({
      success: false,
      error: 'OTP submission result is uncertain. Verify the existing Paystack payout.',
      status: 'processing',
      payoutReference: txn.payout_reference
    });
  }
});

// --------------------------------------------------
// VERIFY AN EXISTING PAYSTACK PAYOUT
// Never creates another transfer.
// --------------------------------------------------

router.post('/withdraw/:id/verify', async (req, res) => {
  try {
    const result = await query(
      `SELECT
        id,
        status,
        payout_reference,
        admin_note,
        amount
       FROM transactions
       WHERE id = $1
         AND type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const txn = result.rows[0];

    if (!txn.payout_reference) {
      return res.status(400).json({
        success: false,
        error: 'No Paystack payout reference exists.'
      });
    }

    if (
      !['processing', 'payout_failed'].includes(txn.status)
    ) {
      return res.status(400).json({
        success: false,
        error: `Cannot verify withdrawal with status ${txn.status}`
      });
    }

    if (
      String(txn.admin_note || '').includes(
        'OTP finalization is currently being submitted'
      )
    ) {
      return res.status(409).json({
        success: false,
        error: 'OTP finalization is currently being submitted. Wait before verifying again.'
      });
    }

    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const identityError = validatePaystackPayoutIdentity(verified, txn);
    if (identityError) {
      return res.status(502).json({
        success: false,
        error: `Paystack payout verification did not match this withdrawal: ${identityError}`,
        status: 'processing',
        payoutReference: txn.payout_reference
      });
    }

    await recordVerifiedPayoutFee(txn, verified);

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await completeWithdrawal(
        txn,
        'Paystack verification confirmed successful payout.',
        verified
      );

      return res.json({
        success: true,
        message: 'Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status IN ('processing','payout_failed')`,
        [
          `Paystack verification result: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    if (status === 'otp') {
      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack still reports OTP required. Do not resubmit until the existing payout has been reviewed.'
         WHERE id = $1
           AND payout_reference = $2
           AND status = 'processing'`,
        [txn.id, txn.payout_reference]
      );
    }

    return res.json({
      success: true,
      message: 'Paystack has not confirmed a final result yet.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('Payout verification:', error.message);

    return res.status(502).json({
      success: false,
      error: 'Could not verify payout. Do not submit another transfer.'
    });
  }
});

// --------------------------------------------------
// REJECT PENDING OR VERIFIED-FAILED WITHDRAWAL AND REFUND
// --------------------------------------------------

router.post('/withdraw/:id/reject', async (req, res) => {
  try {
    const candidateResult = await query(
      `SELECT *
       FROM transactions
       WHERE id = $1
         AND type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!candidateResult.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const candidate = candidateResult.rows[0];
    let verifiedPayout = null;
    let verifiedFailureStatus = null;

    if (candidate.status === 'payout_failed') {
      if (!candidate.payout_reference) {
        return res.status(409).json({
          success: false,
          error: 'A failed payout without a saved Paystack reference cannot be refunded automatically.'
        });
      }

      verifiedPayout = await paystackVerifyTransfer(candidate.payout_reference);
      const identityError = validatePaystackPayoutIdentity(
        verifiedPayout,
        candidate
      );

      if (identityError) {
        return res.status(409).json({
          success: false,
          error: `Refund blocked because Paystack verification did not match this withdrawal: ${identityError}`
        });
      }

      verifiedFailureStatus = normalizePaystackStatus(
        verifiedPayout.transferStatus
      );

      if (!isFailedPayout(verifiedFailureStatus)) {
        return res.status(409).json({
          success: false,
          error: `Refund blocked. Paystack currently reports "${verifiedFailureStatus || 'unknown'}", not a confirmed terminal failure.`
        });
      }
    } else if (candidate.status !== 'pending') {
      return res.status(400).json({
        success: false,
        error: `Only an unsubmitted pending withdrawal or a freshly verified failed payout can be refunded. Current status: ${candidate.status}`
      });
    }

    const result = await withTransaction(async client => {
      const withdrawalResult = await client.query(
        `SELECT *
         FROM transactions
         WHERE id = $1
           AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!withdrawalResult.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = withdrawalResult.rows[0];

      if (candidate.status === 'pending') {
        if (txn.status !== 'pending' || txn.payout_reference) {
          const error = new Error(
            'Withdrawal is no longer an unsubmitted pending request. No refund was made.'
          );
          error.status = 409;
          throw error;
        }
      } else {
        if (
          txn.status !== 'payout_failed' ||
          txn.payout_reference !== candidate.payout_reference
        ) {
          const error = new Error(
            'Payout state changed while verification was running. No refund was made.'
          );
          error.status = 409;
          throw error;
        }

        const identityError = validatePaystackPayoutIdentity(
          verifiedPayout,
          txn
        );
        const currentPaystackStatus = normalizePaystackStatus(
          verifiedPayout?.transferStatus
        );

        if (identityError || !isFailedPayout(currentPaystackStatus)) {
          const error = new Error(
            identityError ||
            'Paystack no longer confirms a terminal failed payout. No refund was made.'
          );
          error.status = 409;
          throw error;
        }

        await recordPaystackWithdrawalFee(client, {
          transactionId: txn.id,
          payoutReference: txn.payout_reference,
          feePesewas: verifiedPayout.feeChargedPesewas,
          transferStatus: verifiedPayout.transferStatus,
          createdBy: req.user.id,
        });
      }

      const principal = money(Math.abs(Number(txn.amount)));
      const fee = money(txn.withdrawal_fee || 0);
      const refundAmount = money(principal + fee);

      if (
        !Number.isFinite(principal) ||
        !Number.isFinite(fee) ||
        !Number.isFinite(refundAmount) ||
        principal <= 0 ||
        fee < 0 ||
        refundAmount <= 0
      ) {
        throw new Error('Invalid withdrawal refund amount');
      }

      const userResult = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + $1
         WHERE id = $2
         RETURNING balance`,
        [refundAmount, txn.user_id]
      );

      if (!userResult.rows.length) {
        throw new Error('Customer wallet not found');
      }

      const expectedStatus = candidate.status === 'pending'
        ? 'pending'
        : 'payout_failed';

      const adminNote = candidate.status === 'pending'
        ? 'Rejected by admin before payout submission. Principal and recorded withdrawal fee refunded.'
        : `Paystack freshly verified payout status "${verifiedFailureStatus}". Principal and recorded withdrawal fee refunded.`;

      const updateResult = await client.query(
        `UPDATE transactions
         SET status = 'rejected',
             processed_by = $1,
             processed_at = NOW(),
             admin_note = $2
         WHERE id = $3
           AND status = $4
           AND payout_reference IS NOT DISTINCT FROM $5`,
        [
          req.user.id,
          adminNote,
          txn.id,
          expectedStatus,
          candidate.status === 'pending' ? null : candidate.payout_reference
        ]
      );

      if (updateResult.rowCount !== 1) {
        throw new Error(
          'Withdrawal status changed before refund completion.'
        );
      }

      return {
        principal,
        fee,
        refundAmount,
        balance: Number(userResult.rows[0].balance)
      };
    });

    return res.json({
      success: true,
      message: 'Withdrawal rejected and wallet refunded.',
      refunded: result.refundAmount,
      principalRefunded: result.principal,
      feeRefunded: result.fee,
      balance: result.balance
    });
  } catch (error) {
    return routeError(
      res,
      error,
      'Withdrawal rejection and refund failed.'
    );
  }
});

// --------------------------------------------------
// BLOCK / UNBLOCK USERS
// --------------------------------------------------

router.post('/users/:id/block', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot block yourself'
      });
    }

    const result = await query(
      'UPDATE users SET blocked = true WHERE id = $1 RETURNING id',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: 'User suspended'
    });
  } catch (error) {
    console.error('Block user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Block failed'
    });
  }
});

router.post('/users/:id/unblock', async (req, res) => {
  try {
    const result = await query(
      'UPDATE users SET blocked = false WHERE id = $1 RETURNING id',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: 'User unsuspended'
    });
  } catch (error) {
    console.error('Unblock user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Unblock failed'
    });
  }
});

// --------------------------------------------------
// RESET PASSWORD
// --------------------------------------------------

router.post('/users/:id/reset-password', async (req, res) => {
  try {
    const newPassword = req.body?.newPassword;

    if (
      typeof newPassword !== 'string' ||
      newPassword.length < 6
    ) {
      return res.status(400).json({
        success: false,
        error: 'New password must be at least 6 characters'
      });
    }

    const result = await query(
      'SELECT id, email, role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    if (
      result.rows[0].role === 'admin' &&
      String(result.rows[0].id) !== String(req.user.id)
    ) {
      return res.status(403).json({
        success: false,
        error: 'Cannot reset another admin password'
      });
    }

const hashed = await hashPassword(newPassword);

    await query(
      'UPDATE users SET password = $1 WHERE id = $2',
      [hashed, req.params.id]
    );

    return res.json({
      success: true,
      message: `Password reset for ${result.rows[0].email}.`
    });
  } catch (error) {
    console.error('Password reset:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Reset failed'
    });
  }
});

// --------------------------------------------------
// ADJUST BALANCE
// --------------------------------------------------

router.post('/users/:id/adjust-balance', async (req, res) => {
  try {
    const { amount, type, reason } = req.body || {};

    const amt = money(amount);

    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Amount must be greater than zero'
      });
    }

    if (!['add', 'subtract'].includes(type)) {
      return res.status(400).json({
        success: false,
        error: 'Adjustment type must be add or subtract'
      });
    }

    const delta = type === 'subtract' ? -amt : amt;

    const adjustmentReason =
      String(reason || 'Admin adjustment').trim().slice(0, 250);

    const updatedBalance = await withTransaction(async client => {
      const updated = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + $1
         WHERE id = $2
           AND (
             $1 >= 0
             OR COALESCE(balance, 0) + $1 >= 0
           )
         RETURNING id, balance`,
        [delta, req.params.id]
      );

      if (!updated.rows.length) {
        const exists = await client.query(
          'SELECT id FROM users WHERE id = $1',
          [req.params.id]
        );

        if (!exists.rows.length) {
          throw new Error('User not found');
        }

        const error = new Error(
          'Insufficient wallet balance for this deduction.'
        );
        error.status = 400;
        throw error;
      }

      await client.query(
        `INSERT INTO transactions
         (id, user_id, type, title, amount, status, created_at)
         VALUES ($1,$2,$3,$4,$5,'completed',NOW())`,
        [
          'adj-' + crypto.randomUUID(),
          req.params.id,
          'adjustment',
          adjustmentReason,
          delta
        ]
      );

      return Number(updated.rows[0].balance);
    });

    return res.json({
      success: true,
      message: `Balance ${type === 'subtract' ? 'reduced' : 'added'} by GH₵${amt.toFixed(2)}`,
      balance: updatedBalance
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        success: false,
        error: error.message
      });
    }

    console.error('Adjust balance:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Adjust failed'
    });
  }
});

// --------------------------------------------------
// PROMOTE AGENT
// --------------------------------------------------

router.post('/users/:id/promote', async (req, res) => {
  try {
    const { tier } = req.body || {};

    if (!['bronze', 'gold', 'diamond'].includes(tier)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid tier'
      });
    }

    const result = await query(
      'UPDATE users SET agent_tier = $1 WHERE id = $2 RETURNING id',
      [tier, req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: `Promoted to ${tier}`
    });
  } catch (error) {
    console.error('Promote user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Promote failed'
    });
  }
});

// --------------------------------------------------
// DELETE USER
// Preserve financial audit history.
//
// Users with financial records cannot be hard-deleted.
// Block the account instead.
// --------------------------------------------------

router.delete('/users/:id', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot delete yourself'
      });
    }

    const result = await query(
      'SELECT id, role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    if (result.rows[0].role === 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Cannot delete admin'
      });
    }

    const financialRecords = await query(
      `SELECT
        (
          SELECT COUNT(*)::int
          FROM transactions
          WHERE user_id = $1
        ) AS transactions,
        (
          SELECT COUNT(*)::int
          FROM withdrawal_revenue
          WHERE user_id = $1
        ) AS withdrawal_revenue,
        (
          SELECT COUNT(*)::int
          FROM pending_payments
          WHERE user_id = $1
        ) AS pending_payments`,
      [req.params.id]
    );

    const records = financialRecords.rows[0];

    const hasFinancialHistory =
      Number(records.transactions) > 0 ||
      Number(records.withdrawal_revenue) > 0 ||
      Number(records.pending_payments) > 0;

    if (hasFinancialHistory) {
      return res.status(409).json({
        success: false,
        error: 'This account has financial records and cannot be permanently deleted. Block the account instead to preserve AMG financial audit history.',
        financialHistory: {
          transactions: Number(records.transactions),
          withdrawalRevenue: Number(records.withdrawal_revenue),
          pendingPayments: Number(records.pending_payments)
        }
      });
    }

    await withTransaction(async client => {
      await client.query(
        'DELETE FROM users WHERE id = $1',
        [req.params.id]
      );
    });

    return res.json({
      success: true,
      message: 'User deleted. No financial history was removed.'
    });
  } catch (error) {
    console.error('Delete user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Delete failed'
    });
  }
});

export default router;

           THEN COALESCE(p.provider_response->'data'->>'balanceBefore', p.bundle->'provider'->'data'->>'balanceBefore')::numeric(14,2)
           ELSE NULL
         END AS provider_balance_before,
         CASE
           WHEN COALESCE(p.provider_response->'data'->>'balanceAfter', p.bundle->'provider'->'data'->>'balanceAfter') ~ '^-?[0-9]+([.][0-9]+)?
         COALESCE(t.actual_provider_cost_source, p.actual_provider_cost_source) AS actual_provider_cost_source,
         COALESCE(t.actual_provider_cost_confirmed_at, p.actual_provider_cost_confirmed_at) AS actual_provider_cost_confirmed_at,
         p.paystack_fee,
         COALESCE(p.paystack_fee_status, 'not_applicable') AS paystack_fee_status,
         p.paystack_channel,
         CASE
           WHEN t.status = 'success'
             AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
             AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) IS NOT NULL
           THEN ROUND(ABS(t.amount) - COALESCE(t.actual_provider_cost, p.actual_provider_cost), 2)
           ELSE NULL
         END AS realized_gross_margin,
         CASE
           WHEN t.status = 'success'
             AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
             AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) IS NOT NULL
             AND (t.reference LIKE 'AMG-BUY-%' OR p.paystack_fee_status = 'confirmed')
           THEN ROUND(
             ABS(t.amount) - COALESCE(t.actual_provider_cost, p.actual_provider_cost)
             - CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 0 ELSE COALESCE(p.paystack_fee, 0) END,
             2
           )
           ELSE NULL
         END AS realized_net_contribution,
         COUNT(*) OVER()::int AS total_count
       FROM transactions t
       LEFT JOIN pending_payments p ON p.reference = t.reference
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.amount < 0
         AND LOWER(COALESCE(t.type, '')) IN ('data','checker','yello','telecel','at','at_premium')
         AND (
           t.reference LIKE 'AMG-BUY-%'
           OR COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
           OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
         )
         AND ($3 = '' OR LOWER(t.status) = $3 OR LOWER(COALESCE(p.delivery_status,'')) = $3 OR LOWER(COALESCE(p.payment_status,'')) = $3)
         AND (
           $4 = ''
           OR t.reference ILIKE '%' || $4 || '%'
           OR COALESCE(t.subtitle,'') ILIKE '%' || $4 || '%'
           OR COALESCE(u.full_name,'') ILIKE '%' || $4 || '%'
           OR COALESCE(u.email,'') ILIKE '%' || $4 || '%'
           OR COALESCE(p.provider_reference,'') ILIKE '%' || $4 || '%'
         )
       ORDER BY t.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset, status, search]
    );

    return res.json({
      success: true,
      page,
      limit,
      total: result.rows[0]?.total_count || 0,
      purchases: result.rows.map(({ total_count, ...row }) => ({
        ...row,
        selling_price: Number(row.selling_price || 0),
        configured_provider_cost: row.configured_provider_cost === null ? null : Number(row.configured_provider_cost),
        actual_provider_cost: row.actual_provider_cost === null ? null : Number(row.actual_provider_cost),
        provider_reported_price: row.provider_reported_price === null ? null : Number(row.provider_reported_price),
        paystack_fee: row.paystack_fee === null ? null : Number(row.paystack_fee),
        realized_gross_margin: row.realized_gross_margin === null ? null : Number(row.realized_gross_margin),
        realized_net_contribution: row.realized_net_contribution === null ? null : Number(row.realized_net_contribution),
      })),
    });
  } catch (error) {
    console.error('Finance purchase activity:', error.message);
    return res.status(500).json({ success: false, error: 'Could not load purchase finance activity.' });
  }
});

router.get('/finance/ledger', async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit || '100', 10) || 100));
    const offset = (page - 1) * limit;
    const status = String(req.query.status || '').trim().toLowerCase().slice(0, 20);
    const search = String(req.query.search || '').trim().slice(0, 120);

    const result = await query(
      `SELECT
         id, entry_type, category, direction, amount, currency,
         source_type, source_id, reference, description, status,
         metadata, created_by, created_at,
         COUNT(*) OVER()::int AS total_count
       FROM business_ledger_entries
       WHERE ($3 = '' OR LOWER(status) = $3)
         AND (
           $4 = ''
           OR reference ILIKE '%' || $4 || '%'
           OR category ILIKE '%' || $4 || '%'
           OR description ILIKE '%' || $4 || '%'
           OR source_type ILIKE '%' || $4 || '%'
         )
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset, status, search]
    );

    return res.json({
      success: true,
      page,
      limit,
      total: result.rows[0]?.total_count || 0,
      entries: result.rows.map(({ total_count, ...row }) => ({
        ...row,
        amount: Number(row.amount || 0),
      })),
    });
  } catch (error) {
    console.error('Finance ledger activity:', error.message);
    return res.status(500).json({ success: false, error: 'Could not load business ledger activity.' });
  }
});

// CENTRAL FINANCE RECONCILIATION
// Book balances are based on recorded data. They are not external bank
// statement balances; customer wallets are liabilities, not revenue.
// --------------------------------------------------

router.get('/finance/reconciliation', async (req, res) => {
  try {
    const [wallet, walletFunding, payments, withdrawals, purchases, pendingPurchases, businessExpenses, ledgerFees, ledger, cashAccounts] =
      await Promise.all([
        query(`
          SELECT COUNT(*)::int AS customer_count,
                 COALESCE(SUM(balance),0)::numeric(14,2) AS customer_wallet_liability
          FROM users
        `),

        query(`
          SELECT
            (SELECT COUNT(*)::int FROM pending_payments
             WHERE LOWER(COALESCE(service,'')) = 'wallet'
               AND payment_status = 'paid') AS verified_wallet_topups,
            (SELECT COALESCE(SUM(amount),0)::numeric(14,2) FROM pending_payments
             WHERE LOWER(COALESCE(service,'')) = 'wallet'
               AND payment_status = 'paid') AS verified_wallet_topup_amount,
            (SELECT COUNT(*)::int FROM transactions
             WHERE type = 'deposit' AND status IN ('success','completed')) AS recorded_wallet_deposits,
            (SELECT COALESCE(SUM(amount),0)::numeric(14,2) FROM transactions
             WHERE type = 'deposit' AND status IN ('success','completed')) AS recorded_wallet_deposit_amount
        `),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE payment_status = 'paid')::int AS verified_payments,
            COALESCE(SUM(amount) FILTER (WHERE payment_status = 'paid'),0)::numeric(14,2) AS verified_payment_volume,
            COUNT(*) FILTER (WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed')::int AS payments_with_confirmed_fee,
            COUNT(*) FILTER (WHERE payment_status = 'paid' AND COALESCE(paystack_fee_status, 'unknown') <> 'confirmed')::int AS payments_missing_confirmed_fee,
            COALESCE(SUM(paystack_fee) FILTER (WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed'),0)::numeric(14,2) AS actual_payment_fees,
            COALESCE(SUM(amount * $1::numeric) FILTER (WHERE payment_status = 'paid'),0)::numeric(14,2) AS estimated_payment_fees_at_configured_rate
          FROM pending_payments
        `, [AMG_PAYMENT_FEE_ESTIMATE_RATE]),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE t.status IN ('pending','processing','payout_failed'))::int AS outstanding_withdrawals,
            COALESCE(SUM(COALESCE(t.withdrawal_total_debit, ABS(t.amount) + COALESCE(t.withdrawal_fee,0))) FILTER (WHERE t.status IN ('pending','processing','payout_failed')),0)::numeric(14,2) AS customer_funds_held_for_withdrawals,
            COUNT(*) FILTER (WHERE t.status = 'completed')::int AS completed_withdrawal_transactions,
            COALESCE(SUM(ABS(t.amount)) FILTER (WHERE t.status = 'completed'),0)::numeric(14,2) AS completed_withdrawal_transaction_principal,
            COUNT(*) FILTER (WHERE t.status = 'completed' AND r.transaction_id IS NULL)::int AS completed_withdrawals_missing_revenue_record,
            COALESCE(SUM(ABS(t.amount)) FILTER (WHERE t.status = 'completed' AND r.transaction_id IS NULL),0)::numeric(14,2) AS completed_withdrawal_principal_missing_revenue_record,
            COALESCE(SUM(r.withdrawal_amount),0)::numeric(14,2) AS completed_withdrawal_principal,
            COALESCE(SUM(r.service_fee),0)::numeric(14,2) AS completed_amg_service_fees,
            COALESCE(SUM(t.payout_fee) FILTER (WHERE t.payout_fee_status = 'confirmed'),0)::numeric(14,2) AS actual_paystack_transfer_fees,
            COALESCE(SUM(r.paystack_fee) FILTER (WHERE r.status = 'completed' AND r.paystack_fee_status <> 'confirmed'),0)::numeric(14,2) AS estimated_paystack_transfer_fees,
            COUNT(*) FILTER (WHERE r.transaction_id IS NOT NULL AND r.paystack_fee_status <> 'confirmed')::int AS completed_payouts_with_estimated_fee,
            COUNT(*) FILTER (WHERE t.payout_reference IS NOT NULL AND COALESCE(t.payout_fee_status, 'unknown') <> 'confirmed')::int AS payout_attempts_without_confirmed_fee
          FROM transactions t
          LEFT JOIN withdrawal_revenue r
            ON r.transaction_id = t.id AND r.status = 'completed'
          WHERE t.type IN ('withdraw','withdrawal')
        `),

        query(`
          WITH successful_purchases AS (
            SELECT t.id, t.reference, ABS(t.amount)::numeric(14,2) AS sale_amount,
              COALESCE(t.provider_cost, p.provider_cost, 0)::numeric(14,2) AS configured_provider_cost,
              COALESCE(t.actual_provider_cost, p.actual_provider_cost)::numeric(14,2) AS actual_provider_cost,
              COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') AS actual_provider_cost_status,
              CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END AS source_type,
              CASE WHEN LOWER(COALESCE(t.type,'')) IN ('data','yello','telecel','at','at_premium') THEN 'data_sale' ELSE 'checker_sale' END AS category
            FROM transactions t
            LEFT JOIN pending_payments p ON p.reference = t.reference
            WHERE LOWER(COALESCE(t.status,'')) = 'success' AND t.amount < 0
              AND (t.reference LIKE 'AMG-BUY-%' OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%' OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
              AND (
                t.reference LIKE 'AMG-BUY-%'
                OR (
                  p.payment_status = 'paid'
                  AND (
                    p.status IN ('delivered','done')
                    OR p.delivery_status = 'delivered'
                  )
                )
              )
          )
          SELECT COUNT(*)::int AS successful_delivered_purchases,
            COALESCE(SUM(s.sale_amount),0)::numeric(14,2) AS delivered_sales,
            COUNT(*) FILTER (WHERE e.id IS NULL)::int AS purchases_missing_revenue_entry,
            COALESCE(SUM(s.sale_amount) FILTER (WHERE e.id IS NULL),0)::numeric(14,2) AS sales_missing_revenue_entry,
            COUNT(*) FILTER (
              WHERE COALESCE(s.actual_provider_cost_status, 'unknown') <> 'confirmed'
                 OR s.actual_provider_cost IS NULL
            )::int AS delivered_purchases_missing_actual_provider_cost,
            COALESCE(SUM(s.actual_provider_cost),0)::numeric(14,2) AS delivered_actual_provider_cost,
            COALESCE(SUM(s.sale_amount) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND s.actual_provider_cost IS NOT NULL
            ),0)::numeric(14,2) AS sales_with_confirmed_actual_provider_cost,
            COALESCE(SUM(s.sale_amount - s.actual_provider_cost) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND s.actual_provider_cost IS NOT NULL
            ),0)::numeric(14,2) AS actual_gross_margin_with_confirmed_cost,
            COUNT(*) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND ec.id IS NULL
            )::int AS purchases_missing_provider_cost_ledger_entry,
            COALESCE(SUM(s.actual_provider_cost) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND ec.id IS NULL
            ),0)::numeric(14,2) AS actual_provider_cost_missing_ledger_amount
          FROM successful_purchases s
          LEFT JOIN business_ledger_entries e
            ON e.source_type = s.source_type AND e.source_id = s.id
           AND e.entry_type = 'revenue' AND e.category = s.category AND e.status = 'posted'
          LEFT JOIN business_ledger_entries ec
            ON ec.source_type = s.source_type AND ec.source_id = s.id
           AND ec.entry_type = 'provider_cost'
           AND ec.category = 'datamart_provider_cost'
           AND ec.status = 'posted'
        `),

        query(`
          SELECT
            COUNT(*)::int AS unresolved_paid_purchase_count,
            COALESCE(SUM(ABS(t.amount)),0)::numeric(14,2) AS customer_amount_awaiting_delivery,
            COUNT(*) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
            )::int AS unresolved_orders_with_confirmed_provider_debit,
            COALESCE(SUM(COALESCE(t.actual_provider_cost, p.actual_provider_cost)) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
            ),0)::numeric(14,2) AS confirmed_provider_debits_awaiting_delivery,
            COUNT(*) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') <> 'confirmed'
            )::int AS unresolved_orders_missing_actual_cost_evidence
          FROM transactions t
          LEFT JOIN pending_payments p ON p.reference = t.reference
          WHERE t.amount < 0
            AND (
              t.reference LIKE 'AMG-BUY-%'
              OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
              OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
            )
            AND (
              (t.reference LIKE 'AMG-BUY-%' AND t.status IN ('pending','processing'))
              OR (
                p.reference IS NOT NULL
                AND p.payment_status = 'paid'
                AND NOT (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
              )
            )
        `),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_expense_count,
            COALESCE(SUM(amount) FILTER (WHERE status = 'paid'),0)::numeric(14,2) AS paid_expense_total,
            COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_expense_count,
            COALESCE(SUM(amount) FILTER (WHERE status = 'pending'),0)::numeric(14,2) AS pending_expense_total,
            COUNT(*) FILTER (WHERE status = 'paid' AND cash_account_id IS NULL)::int AS paid_expenses_without_cash_account
          FROM business_expenses
        `),

        query(`
          SELECT
            COALESCE((SELECT SUM(service_fee) FROM withdrawal_revenue WHERE status = 'completed'),0)::numeric(14,2) AS withdrawal_service_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'withdrawal' AND entry_type = 'revenue' AND category = 'withdrawal_service_fee' AND status = 'posted'),0)::numeric(14,2) AS withdrawal_service_fees_posted,
            COALESCE((SELECT SUM(payout_fee) FROM transactions WHERE payout_fee_status = 'confirmed'),0)::numeric(14,2) AS payout_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'withdrawal_payout' AND entry_type = 'expense' AND category = 'paystack_withdrawal_transfer_fee' AND status = 'posted'),0)::numeric(14,2) AS payout_fees_posted,
            COALESCE((SELECT SUM(paystack_fee) FROM pending_payments WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed'),0)::numeric(14,2) AS payment_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'paystack_payment' AND entry_type = 'expense' AND category = 'paystack_payment_processing_fee' AND status = 'posted'),0)::numeric(14,2) AS payment_fees_posted
        `),

        query(`
          SELECT
            COALESCE(SUM(amount) FILTER (WHERE direction = 'credit' AND status = 'posted'),0)::numeric(14,2) AS posted_ledger_credits,
            COALESCE(SUM(amount) FILTER (WHERE direction = 'debit' AND status = 'posted'),0)::numeric(14,2) AS posted_ledger_debits,
            COALESCE(SUM(amount) FILTER (WHERE entry_type = 'revenue' AND status = 'posted'),0)::numeric(14,2) AS posted_revenue,
            COALESCE(SUM(amount) FILTER (WHERE entry_type IN ('expense','provider_cost') AND status = 'posted'),0)::numeric(14,2) AS posted_costs_and_expenses,
            COUNT(*) FILTER (WHERE status = 'posted' AND cash_account_id IS NULL)::int AS posted_entries_not_assigned_to_cash_account
          FROM business_ledger_entries
        `),

        query(`
          SELECT a.id, a.account_name, a.account_type, a.provider, a.currency,
            a.opening_balance::numeric(14,2) AS opening_balance,
            (a.opening_balance
              + COALESCE((SELECT SUM(m.amount) FROM business_cash_movements m WHERE m.to_account_id = a.id AND m.status = 'completed'),0)
              - COALESCE((SELECT SUM(m.amount) FROM business_cash_movements m WHERE m.from_account_id = a.id AND m.status = 'completed'),0)
              - COALESCE((
                  SELECT SUM(e.amount)
                  FROM business_expenses e
                  WHERE e.cash_account_id = a.id
                    AND e.status = 'paid'
                    AND NOT EXISTS (
                      SELECT 1
                      FROM business_ledger_entries le
                      WHERE le.source_type = 'business_expense'
                        AND le.source_id = e.id
                        AND le.entry_type = 'expense'
                        AND le.status = 'posted'
                    )
                ),0)
              + COALESCE((SELECT SUM(CASE WHEN l.direction = 'credit' THEN l.amount ELSE -l.amount END) FROM business_ledger_entries l WHERE l.cash_account_id = a.id AND l.status = 'posted'),0)
            )::numeric(14,2) AS book_balance
          FROM business_cash_accounts a WHERE a.active = true ORDER BY a.account_name
        `)
      ]);

    let livePaystackBalance = {
      available: false,
      currency: 'GHS',
      error: 'Live Paystack balance is unavailable.',
    };

    try {
      const balance = await paystackGetBalance('GHS');
      const paystackBookAccount = cashAccounts.rows.find(account =>
        String(account.provider || '').toLowerCase().includes('paystack') ||
        String(account.account_name || '').toLowerCase().includes('paystack')
      );

      livePaystackBalance = {
        available: true,
        currency: 'GHS',
        availableBalance: balance.balanceGHS,
        bookBalance: paystackBookAccount
          ? Number(paystackBookAccount.book_balance)
          : null,
        varianceVsBookBalance: paystackBookAccount
          ? Number((balance.balanceGHS - Number(paystackBookAccount.book_balance)).toFixed(2))
          : null,
        matchedCashAccountId: paystackBookAccount?.id || null,
        note: 'Live available merchant balance from Paystack. A difference from the book balance means cash movements/opening balances need reconciliation.',
      };
    } catch (balanceError) {
      console.error('Live Paystack balance lookup failed:', balanceError.message);
      livePaystackBalance.error = 'Could not retrieve the live Paystack merchant balance.';
    }

    return res.json({
      success: true, currency: 'GHS', asOf: new Date().toISOString(),
      livePaystackBalance,
      customerWallets: wallet.rows[0],
      walletFundingReconciliation: {
        ...walletFunding.rows[0],
        amountVariance: Number(walletFunding.rows[0].verified_wallet_topup_amount || 0) -
          Number(walletFunding.rows[0].recorded_wallet_deposit_amount || 0),
        countVariance: Number(walletFunding.rows[0].verified_wallet_topups || 0) -
          Number(walletFunding.rows[0].recorded_wallet_deposits || 0),
      },
      paystackCollections: {
        ...payments.rows[0],
        configuredFeeEstimateRate: AMG_PAYMENT_FEE_ESTIMATE_RATE,
        feeVariance: Number(payments.rows[0].actual_payment_fees || 0) - Number(payments.rows[0].estimated_payment_fees_at_configured_rate || 0),
        feeNote: 'The 2% rate is AMG’s planning estimate only. Actual fees are taken from each Paystack verification response.'
      },
      withdrawals: withdrawals.rows[0],
      servicePurchases: purchases.rows[0],
      pendingPurchases: pendingPurchases.rows[0],
      businessExpenses: businessExpenses.rows[0],
      businessLedger: ledger.rows[0],
      revenueAndFeeLedgerReconciliation: {
        ...ledgerFees.rows[0],
        withdrawalServiceFeeVariance: Number(ledgerFees.rows[0].withdrawal_service_fees_expected || 0) -
          Number(ledgerFees.rows[0].withdrawal_service_fees_posted || 0),
        payoutFeeVariance: Number(ledgerFees.rows[0].payout_fees_expected || 0) -
          Number(ledgerFees.rows[0].payout_fees_posted || 0),
        paymentFeeVariance: Number(ledgerFees.rows[0].payment_fees_expected || 0) -
          Number(ledgerFees.rows[0].payment_fees_posted || 0),
      },
      cashAccounts: cashAccounts.rows,
      cashNote: 'Cash-account book balances use recorded opening balances, completed internal cash movements, paid expenses not already posted to the ledger, and assigned posted ledger entries. They are not live bank or provider balances. Business expenses are shown separately because their integration into the P&L ledger must be reconciled before combining totals.'
    });
  } catch (error) {
    console.error('Finance reconciliation:', error.message);
    return res.status(500).json({ success: false, error: 'Could not build the finance reconciliation report.' });
  }
});

// --------------------------------------------------
// IDEMPOTENT BACKFILL FOR DELIVERED SERVICE PURCHASES
// --------------------------------------------------

router.post('/finance/reconcile/purchase-ledger', async (req, res) => {
  const requestedLimit = Number(req.body?.limit || 250);
  const limit = Number.isFinite(requestedLimit) ? Math.min(500, Math.max(1, Math.floor(requestedLimit))) : 250;
  const confirm = req.body?.confirm === true;

  try {
    const result = await withTransaction(async client => {
      const missing = await client.query(`
        SELECT t.id, t.user_id, t.type, t.title, t.subtitle, t.reference,
          t.amount, t.provider_cost, t.actual_provider_cost, t.actual_provider_cost_status, t.purchase_network,
          p.network AS pending_network, p.provider_cost AS pending_provider_cost, p.actual_provider_cost AS pending_actual_provider_cost, p.actual_provider_cost_status AS pending_actual_provider_cost_status, p.bundle
        FROM transactions t
        LEFT JOIN pending_payments p ON p.reference = t.reference
        WHERE LOWER(COALESCE(t.status,'')) = 'success' AND t.amount < 0
          AND (t.reference LIKE 'AMG-BUY-%' OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%' OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
          AND (
            t.reference LIKE 'AMG-BUY-%'
            OR (
              p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
            )
          )
          AND (
            NOT EXISTS (
              SELECT 1 FROM business_ledger_entries e
              WHERE e.source_type = CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
                AND e.source_id = t.id AND e.entry_type = 'revenue'
                AND e.category = CASE WHEN LOWER(COALESCE(t.type,'')) IN ('data','yello','telecel','at','at_premium') THEN 'data_sale' ELSE 'checker_sale' END
                AND e.status = 'posted'
            )
            OR (
              COALESCE(t.actual_provider_cost, p.actual_provider_cost, 0) > 0 AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') = 'confirmed'
              AND NOT EXISTS (
                SELECT 1 FROM business_ledger_entries ec
                WHERE ec.source_type = CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
                  AND ec.source_id = t.id
                  AND ec.entry_type = 'provider_cost'
                  AND ec.category = 'datamart_provider_cost'
                  AND ec.status = 'posted'
              )
            )
          )
        ORDER BY t.created_at ASC LIMIT $1 FOR UPDATE OF t SKIP LOCKED
      `, [limit]);

      if (!confirm) {
        return {
          dryRun: true,
          scanned: missing.rows.length,
          posted: 0,
          limit,
          candidates: missing.rows.map(row => ({
            transactionId: row.id,
            reference: row.reference,
            service: ['data','yello','telecel','at','at_premium'].includes(
              String(row.type || '').toLowerCase()
            ) ? 'data' : 'checker',
            amount: Math.abs(Number(row.amount)),
            providerCost: row.actual_provider_cost !== null && row.actual_provider_cost !== undefined
              ? Number(row.actual_provider_cost)
              : Number(row.pending_actual_provider_cost || 0),
            configuredProviderCost: row.provider_cost !== null && row.provider_cost !== undefined
              ? Number(row.provider_cost)
              : Number(row.pending_provider_cost || 0),
          })),
        };
      }

      let posted = 0;
      for (const row of missing.rows) {
        const type = String(row.type || '').toLowerCase();
        const service = ['data','yello','telecel','at','at_premium'].includes(type) ? 'data' : 'checker';
        const bundle = row.bundle && typeof row.bundle === 'object' ? row.bundle : {};
        const checkerType = /BECE/i.test(String(row.title || bundle.checkerType || '')) ? 'BECE' : service === 'checker' ? 'WAEC' : null;
        const subtitle = String(row.subtitle || '');
        const phone = subtitle.includes('| To ') ? subtitle.split('| To ').pop().trim() : subtitle.replace(/^To\\s+/i, '').trim();
        const transactionCostStatus = String(row.actual_provider_cost_status || '');
        const providerCostStatus = transactionCostStatus === 'confirmed'
          ? transactionCostStatus
          : String(row.pending_actual_provider_cost_status || transactionCostStatus || 'unknown');
        const providerCost = providerCostStatus === 'confirmed'
          ? (row.actual_provider_cost !== null && row.actual_provider_cost !== undefined
              ? Number(row.actual_provider_cost)
              : Number(row.pending_actual_provider_cost || 0))
          : 0;

        await recordBusinessPurchaseLedger(client, {
          transactionId: row.id, reference: row.reference, userId: row.user_id, service,
          sellingPrice: Math.abs(Number(row.amount)), providerCost,
          network: row.purchase_network || row.pending_network || bundle.network || null,
          checkerType, phone: phone || null,
          sourceType: String(row.reference || '').startsWith('AMG-BUY-') ? 'wallet_purchase' : 'quick_purchase'
        });
        posted += 1;
      }
      return { scanned: missing.rows.length, posted, limit };
    });

    return res.json({
      success: true,
      message: confirm
        ? 'Delivered purchase ledger reconciliation completed.'
        : 'Preview only. Send confirm: true after reviewing the candidate list to post these entries.',
      ...result,
    });
  } catch (error) {
    console.error('Purchase ledger reconciliation:', error.message);
    return res.status(500).json({ success: false, error: 'Could not reconcile delivered purchases into the business ledger.' });
  }
});

// --------------------------------------------------
// PRICES
// --------------------------------------------------

router.get('/prices', async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM service_prices ORDER BY service, bundle_name'
    );

    return res.json({
      success: true,
      prices: result.rows
    });
  } catch (error) {
    console.error('Prices:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load prices'
    });
  }
});

router.post('/prices', async (req, res) => {
  try {
    const { id, agentPrice, quickPrice } = req.body || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        error: 'id required'
      });
    }

    const agent = money(agentPrice);
    const quick = money(quickPrice);

    if (
      !Number.isFinite(agent) || agent < 0 ||
      !Number.isFinite(quick) || quick < 0
    ) {
      return res.status(400).json({
        success: false,
        error: 'Invalid price'
      });
    }

    const result = await query(
      `UPDATE service_prices
       SET agent_price = $1,
           quick_price = $2,
           updated_at = NOW()
       WHERE id = $3
       RETURNING id`,
      [agent, quick, id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Price record not found'
      });
    }

    return res.json({
      success: true,
      message: 'Price updated'
    });
  } catch (error) {
    console.error('Update price:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Price update failed'
    });
  }
});

// --------------------------------------------------
// USERS
// --------------------------------------------------

router.get('/users', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();

    let result;

    if (search) {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         WHERE email ILIKE $1
            OR full_name ILIKE $1
            OR phone ILIKE $1
            OR amg_id ILIKE $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [`%${search}%`]
      );
    } else {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         ORDER BY created_at DESC
         LIMIT 100`
      );
    }

    const users = result.rows.map(u => ({
      id: u.id,
      fullName: u.full_name,
      email: u.email,
      phone: u.phone,
      amgId: u.amg_id,
      balance: Number(u.balance || 0),
      role: u.role,
      blocked: u.blocked,
      createdAt: u.created_at
    }));

    return res.json({
      success: true,
      users
    });
  } catch (error) {
    console.error('Users:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load users'
    });
  }
});

// --------------------------------------------------
// TRANSACTIONS
// --------------------------------------------------

router.get('/transactions', async (req, res) => {
  try {
    const requestedLimit = parseInt(
      req.query.limit || 100,
      10
    );

    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 200)
      : 100;

    const status = String(req.query.status || '').trim();

    let result;

    if (status) {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.status = $1
         ORDER BY t.created_at DESC
         LIMIT $2`,
        [status, limit]
      );
    } else {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         ORDER BY t.created_at DESC
         LIMIT $1`,
        [limit]
      );
    }

    return res.json({
      success: true,
      transactions: result.rows
    });
  } catch (error) {
    console.error('Transactions:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load transactions'
    });
  }
});

// --------------------------------------------------
// WITHDRAWAL LIST
// --------------------------------------------------

router.get('/withdrawals', async (req, res) => {
  try {
    const result = await query(`
      SELECT
        t.*,
        u.full_name,
        u.email,
        u.phone AS customer_phone
      FROM transactions t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.type IN ('withdraw','withdrawal')
      ORDER BY t.created_at DESC
      LIMIT 200
    `);

    return res.json({
      success: true,
      withdrawals: result.rows
    });
  } catch (error) {
    console.error('Withdrawals:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load withdrawals'
    });
  }
});

// --------------------------------------------------
// APPROVE WITHDRAWAL
// Check Paystack balance BEFORE claiming the withdrawal.
// --------------------------------------------------

router.post('/withdraw/:id/approve', async (req, res) => {
  let withdrawal;

  try {
    const lookup = await query(
      `SELECT
        t.*,
        u.full_name,
        u.email
       FROM transactions t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.id = $1
         AND t.type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!lookup.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const candidate = lookup.rows[0];

    if (candidate.status !== 'pending') {
      return res.status(400).json({
        success: false,
        error: `Withdrawal cannot be approved. Current status: ${candidate.status}`
      });
    }

    const phone = extractPhone(candidate.subtitle);

    if (!phone || !candidate.withdrawal_network) {
      return res.status(400).json({
        success: false,
        error: 'Withdrawal has no valid saved MoMo number or network.'
      });
    }

    const amount = money(
      Math.abs(Number(candidate.amount))
    );

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid withdrawal amount'
      });
    }

    // PAYSTACK BALANCE DIAGNOSTIC.
    // This check happens before the withdrawal is claimed.

    let balanceCheck;

    try {
      balanceCheck = await paystackCheckTransferBalance({
        amountGHS: amount,
        estimatedFeeGHS: ESTIMATED_PAYSTACK_TRANSFER_FEE
      });

      console.log('AMG PAYSTACK BALANCE DIAGNOSTIC:', {
        withdrawalId: candidate.id,
        currency: balanceCheck.currency,
        availableBalanceGHS: balanceCheck.availableBalanceGHS,
        payoutAmountGHS: balanceCheck.payoutAmountGHS,
        estimatedFeeGHS: balanceCheck.estimatedFeeGHS,
        requiredBalanceGHS: balanceCheck.requiredBalanceGHS,
        shortfallGHS: balanceCheck.shortfallGHS,
        sufficient: balanceCheck.sufficient
      });

    } catch (balanceError) {
      console.error(
        'Paystack balance check failed:',
        balanceError.message
      );

      return res.status(503).json({
        success: false,
        error: 'Could not verify AMG Paystack balance. Withdrawal remains pending.',
        diagnostic: balanceError.message
      });
    }

    if (!balanceCheck || balanceCheck.sufficient !== true) {
      return res.status(409).json({
        success: false,
        error: 'Insufficient Paystack merchant balance.',
        status: 'pending',
        availableBalance: balanceCheck?.availableBalanceGHS ?? null,
        payoutAmount: amount,
        estimatedTransferFee: ESTIMATED_PAYSTACK_TRANSFER_FEE,
        requiredBalance: balanceCheck?.requiredBalanceGHS ?? null,
        shortfall: balanceCheck?.shortfallGHS ?? null,
        currency: balanceCheck?.currency ?? 'GHS'
      });
    }

    // Claim the withdrawal only after the balance check.

    withdrawal = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          t.*,
          u.full_name,
          u.email
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.id = $1
           AND t.type IN ('withdraw','withdrawal')
         FOR UPDATE OF t`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = result.rows[0];

      if (txn.status !== 'pending') {
        const error = new Error(
          `Withdrawal is no longer pending. Current status: ${txn.status}`
        );
        error.status = 409;
        throw error;
      }

      const payoutReference =
        txn.payout_reference ||
        `amg-payout-${crypto.randomUUID()}`;

      await client.query(
        `UPDATE transactions
         SET status = 'processing',
             payout_reference = $1,
             processed_by = $2,
             processed_at = NOW(),
             admin_note = 'Admin approved after Paystack balance check. Preparing payout.'
         WHERE id = $3`,
        [payoutReference, req.user.id, txn.id]
      );

      return {
        ...txn,
        phone: extractPhone(txn.subtitle),
        amount: money(Math.abs(Number(txn.amount))),
        payout_reference: payoutReference
      };
    });

  } catch (error) {
    return routeError(
      res,
      error,
      'Could not prepare withdrawal approval'
    );
  }

  // From this point, we distinguish between:
  // A. No transfer request was submitted.
  // B. A transfer request was submitted and its result may be uncertain.

  let transferRequestStarted = false;

  try {
    const recipient = await paystackCreateMomoRecipient({
      name: withdrawal.full_name || 'AMG Customer',
      phone: withdrawal.phone,
      network: withdrawal.withdrawal_network,
      email: withdrawal.email
    });

    if (!recipient?.recipientCode) {
      throw new Error(
        'Paystack did not return a valid Mobile Money recipient code.'
      );
    }

    await query(
      `UPDATE transactions
       SET payout_recipient_code = $1
       WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
      [
        recipient.recipientCode,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    // Set this BEFORE calling Paystack.
    // If the request times out, the result is uncertain.

    transferRequestStarted = true;

    const transfer = await paystackTransfer({
      amountGHS: withdrawal.amount,
      recipientCode: recipient.recipientCode,
      reference: withdrawal.payout_reference,
      reason: `AMG withdrawal ${withdrawal.reference || withdrawal.id}`
    });

    const transferIdentityError = validatePaystackPayoutIdentity(
      transfer,
      withdrawal
    );

    if (transferIdentityError) {
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack returned a payout with mismatched identity: ${transferIdentityError} Verify the saved reference before taking further action.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: 'Paystack returned payout details that do not match this withdrawal. The withdrawal remains processing and has not been marked completed or refunded.',
        status: 'processing',
        payoutReference: withdrawal.payout_reference
      });
    }

    const transferStatus = normalizePaystackStatus(
      transfer.transferStatus
    );

    if (transfer.transferCode) {
      await query(
        `UPDATE transactions
         SET payout_transfer_code = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          transfer.transferCode,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );
    }

    if (transferStatus === 'otp') {
      if (!transfer.transferCode) {
        await query(
          `UPDATE transactions
           SET admin_note = $1
           WHERE id = $2
             AND status = 'processing'
             AND payout_reference = $3`,
          [
            'Paystack requires OTP, but no transfer code was returned. Verify the existing payout before taking further action.',
            withdrawal.id,
            withdrawal.payout_reference
          ]
        );

        return res.status(502).json({
          success: false,
          message: 'Paystack requires OTP but did not return a transfer code. Verify this payout before retrying.',
          status: 'processing',
          payoutReference: withdrawal.payout_reference
        });
      }

      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack requires OTP confirmation.'
         WHERE id = $1
           AND status = 'processing'
           AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack requires OTP confirmation.',
        status: 'otp_required',
        payoutReference: withdrawal.payout_reference
      });
    }

    // The transfer initiation response is not the final settlement record.
    // Verify the saved reference before marking it completed or failed, and
    // use this response for the provider-reported fee.
    const verifiedPayout = await paystackVerifyTransfer(
      withdrawal.payout_reference
    );

    const verifiedIdentityError = validatePaystackPayoutIdentity(
      verifiedPayout,
      withdrawal
    );

    if (verifiedIdentityError) {
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack verify-transfer identity mismatch: ${verifiedIdentityError} Keep this withdrawal in processing and reconcile the saved reference.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: 'Paystack verification did not match this withdrawal. It remains processing and has not been completed or refunded.',
        status: 'processing',
        payoutReference: withdrawal.payout_reference
      });
    }

    await recordVerifiedPayoutFee(withdrawal, verifiedPayout);

    const verifiedStatus = normalizePaystackStatus(
      verifiedPayout.transferStatus
    );

    if (verifiedStatus === 'otp') {
      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack requires OTP confirmation after transfer verification.'
         WHERE id = $1
           AND status = 'processing'
           AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack requires OTP confirmation.',
        status: 'otp_required',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (verifiedStatus === 'success') {
      await completeWithdrawal(
        withdrawal,
        'Paystack verify-transfer confirmed successful payout.',
        verifiedPayout
      );

      return res.json({
        success: true,
        message: 'Paystack verified the successful withdrawal payout.',
        status: 'completed',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (isFailedPayout(verifiedStatus)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack verify-transfer confirmed ${verifiedStatus}. Review before refunding.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: `Paystack verified ${verifiedStatus}. Review the payout before refunding.`,
        status: 'payout_failed',
        payoutReference: withdrawal.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
      [
        `Paystack verify-transfer status: ${verifiedStatus || 'unknown'}. Awaiting final confirmation.`,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'Payout submitted. Awaiting Paystack confirmation.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });

  } catch (error) {
    console.error('Paystack payout error:', error.message);

    // If paystackTransfer() was never called, no payout was submitted.
    // It is safe to restore the withdrawal to pending.

    if (!transferRequestStarted) {
      try {
        const restored = await restoreUnsubmittedWithdrawal(
          withdrawal
        );

        if (restored.rowCount === 1) {
          return res.status(502).json({
            success: false,
            message: 'Paystack recipient preparation failed. No payout transfer was submitted. The withdrawal has been restored to pending.',
            status: 'pending'
          });
        }

        return res.status(409).json({
          success: false,
          message: 'No transfer request was submitted, but the withdrawal could not be safely restored. Check its current status before taking action.',
          status: 'processing'
        });

      } catch (restoreError) {
        console.error(
          'Could not restore unsubmitted withdrawal:',
          restoreError.message
        );

        return res.status(502).json({
          success: false,
          message: 'No transfer request was submitted, but the database could not restore the withdrawal. Check its status before taking action.',
          status: 'processing'
        });
      }
    }

    // Once the transfer request has started, never reset to pending.
    // The transfer may have reached Paystack even if the request timed out.

    await query(
      `UPDATE transactions
       SET admin_note = 'Payout result is uncertain. Verify the existing Paystack reference before taking further action.'
       WHERE id = $1
         AND status = 'processing'
         AND payout_reference = $2`,
      [withdrawal.id, withdrawal.payout_reference]
    ).catch(updateError => {
      console.error(
        'Could not save payout note:',
        updateError.message
      );
    });

    return res.status(502).json({
      success: false,
      message: 'Payout result is uncertain. Do not approve again. Use Verify Payout.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });
  }
});

// --------------------------------------------------
// FINALIZE PAYSTACK OTP TRANSFER
// --------------------------------------------------

router.post('/withdraw/:id/finalize', async (req, res) => {
  const otp = String(req.body?.otp || '').trim();

  if (!/^\d{4,8}$/.test(otp)) {
    return res.status(400).json({
      success: false,
      error: 'Enter a valid Paystack OTP.'
    });
  }

  let txn;

  try {
    txn = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          id,
          status,
          payout_reference,
          payout_transfer_code,
          admin_note,
          amount
         FROM transactions
         WHERE id = $1
           AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found.');
        error.status = 404;
        throw error;
      }

      const row = result.rows[0];

      if (
        row.status !== 'processing' ||
        !row.payout_reference ||
        !row.payout_transfer_code
      ) {
        const error = new Error(
          'This withdrawal does not have a valid OTP-required Paystack transfer.'
        );
        error.status = 400;
        throw error;
      }

      const note = String(row.admin_note || '');

      // Never resubmit an OTP when a previous submission may
      // still be processing or has an uncertain result.

      if (
        note.includes('OTP finalization is currently being submitted') ||
        note.includes('OTP submitted.') ||
        note.includes('OTP submission result is uncertain')
      ) {
        const error = new Error(
          'An OTP submission has already been attempted. Verify the existing payout before attempting anything else.'
        );
        error.status = 409;
        throw error;
      }

      await client.query(
        `UPDATE transactions
         SET admin_note = 'OTP finalization is currently being submitted. Verify payout before retrying.'
         WHERE id = $1`,
        [row.id]
      );

      return row;
    });
  } catch (error) {
    return routeError(
      res,
      error,
      'Could not prepare OTP finalization.'
    );
  }

  try {
    await paystackFinalizeTransfer({
      transferCode: txn.payout_transfer_code,
      otp
    });

    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const identityError = validatePaystackPayoutIdentity(verified, txn);
    if (identityError) {
      // Preserve the no-resubmit guard, but clear the temporary "submitting"
      // marker so a later verify-only attempt can re-check the saved payout.
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status = 'processing'`,
        [
          `OTP submission result is uncertain. Paystack verification identity mismatch: ${identityError} Do not resubmit the OTP; verify the saved payout again.`,
          txn.id,
          txn.payout_reference
        ]
      ).catch(updateError => {
        console.error('Could not save OTP verification mismatch:', updateError.message);
      });

      return res.status(502).json({
        success: false,
        error: `Paystack payout verification did not match this withdrawal: ${identityError}`,
        status: 'processing',
        payoutReference: txn.payout_reference
      });
    }

    await recordVerifiedPayoutFee(txn, verified);

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await completeWithdrawal(
        txn,
        'Paystack verification confirmed successful payout after OTP finalization.',
        verified
      );

      return res.json({
        success: true,
        message: 'OTP accepted and Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status = 'processing'`,
        [
          `Paystack verification after OTP returned: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
         AND payout_reference = $3
         AND status = 'processing'`,
      [
        `OTP submitted. Paystack status: ${status}. Verify the existing payout before any further OTP attempt.`,
        txn.id,
        txn.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'OTP submitted. Paystack has not confirmed a final result yet. Verify the payout before attempting anything else.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('OTP finalization error:', error.message);

    await query(
      `UPDATE transactions
       SET admin_note = 'OTP submission result is uncertain. Verify Paystack before retrying.'
       WHERE id = $1
         AND payout_reference = $2
         AND status = 'processing'`,
      [txn.id, txn.payout_reference]
    ).catch(updateError => {
      console.error(
        'Could not save OTP note:',
        updateError.message
      );
    });

    return res.status(502).json({
      success: false,
      error: 'OTP submission result is uncertain. Verify the existing Paystack payout.',
      status: 'processing',
      payoutReference: txn.payout_reference
    });
  }
});

// --------------------------------------------------
// VERIFY AN EXISTING PAYSTACK PAYOUT
// Never creates another transfer.
// --------------------------------------------------

router.post('/withdraw/:id/verify', async (req, res) => {
  try {
    const result = await query(
      `SELECT
        id,
        status,
        payout_reference,
        admin_note,
        amount
       FROM transactions
       WHERE id = $1
         AND type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const txn = result.rows[0];

    if (!txn.payout_reference) {
      return res.status(400).json({
        success: false,
        error: 'No Paystack payout reference exists.'
      });
    }

    if (
      !['processing', 'payout_failed'].includes(txn.status)
    ) {
      return res.status(400).json({
        success: false,
        error: `Cannot verify withdrawal with status ${txn.status}`
      });
    }

    if (
      String(txn.admin_note || '').includes(
        'OTP finalization is currently being submitted'
      )
    ) {
      return res.status(409).json({
        success: false,
        error: 'OTP finalization is currently being submitted. Wait before verifying again.'
      });
    }

    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const identityError = validatePaystackPayoutIdentity(verified, txn);
    if (identityError) {
      return res.status(502).json({
        success: false,
        error: `Paystack payout verification did not match this withdrawal: ${identityError}`,
        status: 'processing',
        payoutReference: txn.payout_reference
      });
    }

    await recordVerifiedPayoutFee(txn, verified);

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await completeWithdrawal(
        txn,
        'Paystack verification confirmed successful payout.',
        verified
      );

      return res.json({
        success: true,
        message: 'Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status IN ('processing','payout_failed')`,
        [
          `Paystack verification result: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    if (status === 'otp') {
      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack still reports OTP required. Do not resubmit until the existing payout has been reviewed.'
         WHERE id = $1
           AND payout_reference = $2
           AND status = 'processing'`,
        [txn.id, txn.payout_reference]
      );
    }

    return res.json({
      success: true,
      message: 'Paystack has not confirmed a final result yet.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('Payout verification:', error.message);

    return res.status(502).json({
      success: false,
      error: 'Could not verify payout. Do not submit another transfer.'
    });
  }
});

// --------------------------------------------------
// REJECT PENDING OR VERIFIED-FAILED WITHDRAWAL AND REFUND
// --------------------------------------------------

router.post('/withdraw/:id/reject', async (req, res) => {
  try {
    const candidateResult = await query(
      `SELECT *
       FROM transactions
       WHERE id = $1
         AND type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!candidateResult.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const candidate = candidateResult.rows[0];
    let verifiedPayout = null;
    let verifiedFailureStatus = null;

    if (candidate.status === 'payout_failed') {
      if (!candidate.payout_reference) {
        return res.status(409).json({
          success: false,
          error: 'A failed payout without a saved Paystack reference cannot be refunded automatically.'
        });
      }

      verifiedPayout = await paystackVerifyTransfer(candidate.payout_reference);
      const identityError = validatePaystackPayoutIdentity(
        verifiedPayout,
        candidate
      );

      if (identityError) {
        return res.status(409).json({
          success: false,
          error: `Refund blocked because Paystack verification did not match this withdrawal: ${identityError}`
        });
      }

      verifiedFailureStatus = normalizePaystackStatus(
        verifiedPayout.transferStatus
      );

      if (!isFailedPayout(verifiedFailureStatus)) {
        return res.status(409).json({
          success: false,
          error: `Refund blocked. Paystack currently reports "${verifiedFailureStatus || 'unknown'}", not a confirmed terminal failure.`
        });
      }
    } else if (candidate.status !== 'pending') {
      return res.status(400).json({
        success: false,
        error: `Only an unsubmitted pending withdrawal or a freshly verified failed payout can be refunded. Current status: ${candidate.status}`
      });
    }

    const result = await withTransaction(async client => {
      const withdrawalResult = await client.query(
        `SELECT *
         FROM transactions
         WHERE id = $1
           AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!withdrawalResult.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = withdrawalResult.rows[0];

      if (candidate.status === 'pending') {
        if (txn.status !== 'pending' || txn.payout_reference) {
          const error = new Error(
            'Withdrawal is no longer an unsubmitted pending request. No refund was made.'
          );
          error.status = 409;
          throw error;
        }
      } else {
        if (
          txn.status !== 'payout_failed' ||
          txn.payout_reference !== candidate.payout_reference
        ) {
          const error = new Error(
            'Payout state changed while verification was running. No refund was made.'
          );
          error.status = 409;
          throw error;
        }

        const identityError = validatePaystackPayoutIdentity(
          verifiedPayout,
          txn
        );
        const currentPaystackStatus = normalizePaystackStatus(
          verifiedPayout?.transferStatus
        );

        if (identityError || !isFailedPayout(currentPaystackStatus)) {
          const error = new Error(
            identityError ||
            'Paystack no longer confirms a terminal failed payout. No refund was made.'
          );
          error.status = 409;
          throw error;
        }

        await recordPaystackWithdrawalFee(client, {
          transactionId: txn.id,
          payoutReference: txn.payout_reference,
          feePesewas: verifiedPayout.feeChargedPesewas,
          transferStatus: verifiedPayout.transferStatus,
          createdBy: req.user.id,
        });
      }

      const principal = money(Math.abs(Number(txn.amount)));
      const fee = money(txn.withdrawal_fee || 0);
      const refundAmount = money(principal + fee);

      if (
        !Number.isFinite(principal) ||
        !Number.isFinite(fee) ||
        !Number.isFinite(refundAmount) ||
        principal <= 0 ||
        fee < 0 ||
        refundAmount <= 0
      ) {
        throw new Error('Invalid withdrawal refund amount');
      }

      const userResult = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + $1
         WHERE id = $2
         RETURNING balance`,
        [refundAmount, txn.user_id]
      );

      if (!userResult.rows.length) {
        throw new Error('Customer wallet not found');
      }

      const expectedStatus = candidate.status === 'pending'
        ? 'pending'
        : 'payout_failed';

      const adminNote = candidate.status === 'pending'
        ? 'Rejected by admin before payout submission. Principal and recorded withdrawal fee refunded.'
        : `Paystack freshly verified payout status "${verifiedFailureStatus}". Principal and recorded withdrawal fee refunded.`;

      const updateResult = await client.query(
        `UPDATE transactions
         SET status = 'rejected',
             processed_by = $1,
             processed_at = NOW(),
             admin_note = $2
         WHERE id = $3
           AND status = $4
           AND payout_reference IS NOT DISTINCT FROM $5`,
        [
          req.user.id,
          adminNote,
          txn.id,
          expectedStatus,
          candidate.status === 'pending' ? null : candidate.payout_reference
        ]
      );

      if (updateResult.rowCount !== 1) {
        throw new Error(
          'Withdrawal status changed before refund completion.'
        );
      }

      return {
        principal,
        fee,
        refundAmount,
        balance: Number(userResult.rows[0].balance)
      };
    });

    return res.json({
      success: true,
      message: 'Withdrawal rejected and wallet refunded.',
      refunded: result.refundAmount,
      principalRefunded: result.principal,
      feeRefunded: result.fee,
      balance: result.balance
    });
  } catch (error) {
    return routeError(
      res,
      error,
      'Withdrawal rejection and refund failed.'
    );
  }
});

// --------------------------------------------------
// BLOCK / UNBLOCK USERS
// --------------------------------------------------

router.post('/users/:id/block', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot block yourself'
      });
    }

    const result = await query(
      'UPDATE users SET blocked = true WHERE id = $1 RETURNING id',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: 'User suspended'
    });
  } catch (error) {
    console.error('Block user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Block failed'
    });
  }
});

router.post('/users/:id/unblock', async (req, res) => {
  try {
    const result = await query(
      'UPDATE users SET blocked = false WHERE id = $1 RETURNING id',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: 'User unsuspended'
    });
  } catch (error) {
    console.error('Unblock user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Unblock failed'
    });
  }
});

// --------------------------------------------------
// RESET PASSWORD
// --------------------------------------------------

router.post('/users/:id/reset-password', async (req, res) => {
  try {
    const newPassword = req.body?.newPassword;

    if (
      typeof newPassword !== 'string' ||
      newPassword.length < 6
    ) {
      return res.status(400).json({
        success: false,
        error: 'New password must be at least 6 characters'
      });
    }

    const result = await query(
      'SELECT id, email, role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    if (
      result.rows[0].role === 'admin' &&
      String(result.rows[0].id) !== String(req.user.id)
    ) {
      return res.status(403).json({
        success: false,
        error: 'Cannot reset another admin password'
      });
    }

const hashed = await hashPassword(newPassword);

    await query(
      'UPDATE users SET password = $1 WHERE id = $2',
      [hashed, req.params.id]
    );

    return res.json({
      success: true,
      message: `Password reset for ${result.rows[0].email}.`
    });
  } catch (error) {
    console.error('Password reset:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Reset failed'
    });
  }
});

// --------------------------------------------------
// ADJUST BALANCE
// --------------------------------------------------

router.post('/users/:id/adjust-balance', async (req, res) => {
  try {
    const { amount, type, reason } = req.body || {};

    const amt = money(amount);

    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Amount must be greater than zero'
      });
    }

    if (!['add', 'subtract'].includes(type)) {
      return res.status(400).json({
        success: false,
        error: 'Adjustment type must be add or subtract'
      });
    }

    const delta = type === 'subtract' ? -amt : amt;

    const adjustmentReason =
      String(reason || 'Admin adjustment').trim().slice(0, 250);

    const updatedBalance = await withTransaction(async client => {
      const updated = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + $1
         WHERE id = $2
           AND (
             $1 >= 0
             OR COALESCE(balance, 0) + $1 >= 0
           )
         RETURNING id, balance`,
        [delta, req.params.id]
      );

      if (!updated.rows.length) {
        const exists = await client.query(
          'SELECT id FROM users WHERE id = $1',
          [req.params.id]
        );

        if (!exists.rows.length) {
          throw new Error('User not found');
        }

        const error = new Error(
          'Insufficient wallet balance for this deduction.'
        );
        error.status = 400;
        throw error;
      }

      await client.query(
        `INSERT INTO transactions
         (id, user_id, type, title, amount, status, created_at)
         VALUES ($1,$2,$3,$4,$5,'completed',NOW())`,
        [
          'adj-' + crypto.randomUUID(),
          req.params.id,
          'adjustment',
          adjustmentReason,
          delta
        ]
      );

      return Number(updated.rows[0].balance);
    });

    return res.json({
      success: true,
      message: `Balance ${type === 'subtract' ? 'reduced' : 'added'} by GH₵${amt.toFixed(2)}`,
      balance: updatedBalance
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        success: false,
        error: error.message
      });
    }

    console.error('Adjust balance:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Adjust failed'
    });
  }
});

// --------------------------------------------------
// PROMOTE AGENT
// --------------------------------------------------

router.post('/users/:id/promote', async (req, res) => {
  try {
    const { tier } = req.body || {};

    if (!['bronze', 'gold', 'diamond'].includes(tier)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid tier'
      });
    }

    const result = await query(
      'UPDATE users SET agent_tier = $1 WHERE id = $2 RETURNING id',
      [tier, req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: `Promoted to ${tier}`
    });
  } catch (error) {
    console.error('Promote user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Promote failed'
    });
  }
});

// --------------------------------------------------
// DELETE USER
// Preserve financial audit history.
//
// Users with financial records cannot be hard-deleted.
// Block the account instead.
// --------------------------------------------------

router.delete('/users/:id', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot delete yourself'
      });
    }

    const result = await query(
      'SELECT id, role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    if (result.rows[0].role === 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Cannot delete admin'
      });
    }

    const financialRecords = await query(
      `SELECT
        (
          SELECT COUNT(*)::int
          FROM transactions
          WHERE user_id = $1
        ) AS transactions,
        (
          SELECT COUNT(*)::int
          FROM withdrawal_revenue
          WHERE user_id = $1
        ) AS withdrawal_revenue,
        (
          SELECT COUNT(*)::int
          FROM pending_payments
          WHERE user_id = $1
        ) AS pending_payments`,
      [req.params.id]
    );

    const records = financialRecords.rows[0];

    const hasFinancialHistory =
      Number(records.transactions) > 0 ||
      Number(records.withdrawal_revenue) > 0 ||
      Number(records.pending_payments) > 0;

    if (hasFinancialHistory) {
      return res.status(409).json({
        success: false,
        error: 'This account has financial records and cannot be permanently deleted. Block the account instead to preserve AMG financial audit history.',
        financialHistory: {
          transactions: Number(records.transactions),
          withdrawalRevenue: Number(records.withdrawal_revenue),
          pendingPayments: Number(records.pending_payments)
        }
      });
    }

    await withTransaction(async client => {
      await client.query(
        'DELETE FROM users WHERE id = $1',
        [req.params.id]
      );
    });

    return res.json({
      success: true,
      message: 'User deleted. No financial history was removed.'
    });
  } catch (error) {
    console.error('Delete user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Delete failed'
    });
  }
});

export default router;

           THEN COALESCE(p.provider_response->'data'->>'balanceAfter', p.bundle->'provider'->'data'->>'balanceAfter')::numeric(14,2)
           ELSE NULL
         END AS provider_balance_after,
         COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') AS actual_provider_cost_status,
         COALESCE(t.actual_provider_cost_source, p.actual_provider_cost_source) AS actual_provider_cost_source,
         COALESCE(t.actual_provider_cost_confirmed_at, p.actual_provider_cost_confirmed_at) AS actual_provider_cost_confirmed_at,
         p.paystack_fee,
         COALESCE(p.paystack_fee_status, 'not_applicable') AS paystack_fee_status,
         p.paystack_channel,
         CASE
           WHEN t.status = 'success'
             AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
             AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) IS NOT NULL
           THEN ROUND(ABS(t.amount) - COALESCE(t.actual_provider_cost, p.actual_provider_cost), 2)
           ELSE NULL
         END AS realized_gross_margin,
         CASE
           WHEN t.status = 'success'
             AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
             AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) IS NOT NULL
             AND (t.reference LIKE 'AMG-BUY-%' OR p.paystack_fee_status = 'confirmed')
           THEN ROUND(
             ABS(t.amount) - COALESCE(t.actual_provider_cost, p.actual_provider_cost)
             - CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 0 ELSE COALESCE(p.paystack_fee, 0) END,
             2
           )
           ELSE NULL
         END AS realized_net_contribution,
         COUNT(*) OVER()::int AS total_count
       FROM transactions t
       LEFT JOIN pending_payments p ON p.reference = t.reference
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.amount < 0
         AND LOWER(COALESCE(t.type, '')) IN ('data','checker','yello','telecel','at','at_premium')
         AND (
           t.reference LIKE 'AMG-BUY-%'
           OR COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
           OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
         )
         AND ($3 = '' OR LOWER(t.status) = $3 OR LOWER(COALESCE(p.delivery_status,'')) = $3 OR LOWER(COALESCE(p.payment_status,'')) = $3)
         AND (
           $4 = ''
           OR t.reference ILIKE '%' || $4 || '%'
           OR COALESCE(t.subtitle,'') ILIKE '%' || $4 || '%'
           OR COALESCE(u.full_name,'') ILIKE '%' || $4 || '%'
           OR COALESCE(u.email,'') ILIKE '%' || $4 || '%'
           OR COALESCE(p.provider_reference,'') ILIKE '%' || $4 || '%'
         )
       ORDER BY t.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset, status, search]
    );

    return res.json({
      success: true,
      page,
      limit,
      total: result.rows[0]?.total_count || 0,
      purchases: result.rows.map(({ total_count, ...row }) => ({
        ...row,
        selling_price: Number(row.selling_price || 0),
        configured_provider_cost: row.configured_provider_cost === null ? null : Number(row.configured_provider_cost),
        actual_provider_cost: row.actual_provider_cost === null ? null : Number(row.actual_provider_cost),
        provider_reported_price: row.provider_reported_price === null ? null : Number(row.provider_reported_price),
        paystack_fee: row.paystack_fee === null ? null : Number(row.paystack_fee),
        realized_gross_margin: row.realized_gross_margin === null ? null : Number(row.realized_gross_margin),
        realized_net_contribution: row.realized_net_contribution === null ? null : Number(row.realized_net_contribution),
      })),
    });
  } catch (error) {
    console.error('Finance purchase activity:', error.message);
    return res.status(500).json({ success: false, error: 'Could not load purchase finance activity.' });
  }
});

router.get('/finance/ledger', async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit || '100', 10) || 100));
    const offset = (page - 1) * limit;
    const status = String(req.query.status || '').trim().toLowerCase().slice(0, 20);
    const search = String(req.query.search || '').trim().slice(0, 120);

    const result = await query(
      `SELECT
         id, entry_type, category, direction, amount, currency,
         source_type, source_id, reference, description, status,
         metadata, created_by, created_at,
         COUNT(*) OVER()::int AS total_count
       FROM business_ledger_entries
       WHERE ($3 = '' OR LOWER(status) = $3)
         AND (
           $4 = ''
           OR reference ILIKE '%' || $4 || '%'
           OR category ILIKE '%' || $4 || '%'
           OR description ILIKE '%' || $4 || '%'
           OR source_type ILIKE '%' || $4 || '%'
         )
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset, status, search]
    );

    return res.json({
      success: true,
      page,
      limit,
      total: result.rows[0]?.total_count || 0,
      entries: result.rows.map(({ total_count, ...row }) => ({
        ...row,
        amount: Number(row.amount || 0),
      })),
    });
  } catch (error) {
    console.error('Finance ledger activity:', error.message);
    return res.status(500).json({ success: false, error: 'Could not load business ledger activity.' });
  }
});

// CENTRAL FINANCE RECONCILIATION
// Book balances are based on recorded data. They are not external bank
// statement balances; customer wallets are liabilities, not revenue.
// --------------------------------------------------

router.get('/finance/reconciliation', async (req, res) => {
  try {
    const [wallet, walletFunding, payments, withdrawals, purchases, pendingPurchases, businessExpenses, ledgerFees, ledger, cashAccounts] =
      await Promise.all([
        query(`
          SELECT COUNT(*)::int AS customer_count,
                 COALESCE(SUM(balance),0)::numeric(14,2) AS customer_wallet_liability
          FROM users
        `),

        query(`
          SELECT
            (SELECT COUNT(*)::int FROM pending_payments
             WHERE LOWER(COALESCE(service,'')) = 'wallet'
               AND payment_status = 'paid') AS verified_wallet_topups,
            (SELECT COALESCE(SUM(amount),0)::numeric(14,2) FROM pending_payments
             WHERE LOWER(COALESCE(service,'')) = 'wallet'
               AND payment_status = 'paid') AS verified_wallet_topup_amount,
            (SELECT COUNT(*)::int FROM transactions
             WHERE type = 'deposit' AND status IN ('success','completed')) AS recorded_wallet_deposits,
            (SELECT COALESCE(SUM(amount),0)::numeric(14,2) FROM transactions
             WHERE type = 'deposit' AND status IN ('success','completed')) AS recorded_wallet_deposit_amount
        `),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE payment_status = 'paid')::int AS verified_payments,
            COALESCE(SUM(amount) FILTER (WHERE payment_status = 'paid'),0)::numeric(14,2) AS verified_payment_volume,
            COUNT(*) FILTER (WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed')::int AS payments_with_confirmed_fee,
            COUNT(*) FILTER (WHERE payment_status = 'paid' AND COALESCE(paystack_fee_status, 'unknown') <> 'confirmed')::int AS payments_missing_confirmed_fee,
            COALESCE(SUM(paystack_fee) FILTER (WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed'),0)::numeric(14,2) AS actual_payment_fees,
            COALESCE(SUM(amount * $1::numeric) FILTER (WHERE payment_status = 'paid'),0)::numeric(14,2) AS estimated_payment_fees_at_configured_rate
          FROM pending_payments
        `, [AMG_PAYMENT_FEE_ESTIMATE_RATE]),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE t.status IN ('pending','processing','payout_failed'))::int AS outstanding_withdrawals,
            COALESCE(SUM(COALESCE(t.withdrawal_total_debit, ABS(t.amount) + COALESCE(t.withdrawal_fee,0))) FILTER (WHERE t.status IN ('pending','processing','payout_failed')),0)::numeric(14,2) AS customer_funds_held_for_withdrawals,
            COUNT(*) FILTER (WHERE t.status = 'completed')::int AS completed_withdrawal_transactions,
            COALESCE(SUM(ABS(t.amount)) FILTER (WHERE t.status = 'completed'),0)::numeric(14,2) AS completed_withdrawal_transaction_principal,
            COUNT(*) FILTER (WHERE t.status = 'completed' AND r.transaction_id IS NULL)::int AS completed_withdrawals_missing_revenue_record,
            COALESCE(SUM(ABS(t.amount)) FILTER (WHERE t.status = 'completed' AND r.transaction_id IS NULL),0)::numeric(14,2) AS completed_withdrawal_principal_missing_revenue_record,
            COALESCE(SUM(r.withdrawal_amount),0)::numeric(14,2) AS completed_withdrawal_principal,
            COALESCE(SUM(r.service_fee),0)::numeric(14,2) AS completed_amg_service_fees,
            COALESCE(SUM(t.payout_fee) FILTER (WHERE t.payout_fee_status = 'confirmed'),0)::numeric(14,2) AS actual_paystack_transfer_fees,
            COALESCE(SUM(r.paystack_fee) FILTER (WHERE r.status = 'completed' AND r.paystack_fee_status <> 'confirmed'),0)::numeric(14,2) AS estimated_paystack_transfer_fees,
            COUNT(*) FILTER (WHERE r.transaction_id IS NOT NULL AND r.paystack_fee_status <> 'confirmed')::int AS completed_payouts_with_estimated_fee,
            COUNT(*) FILTER (WHERE t.payout_reference IS NOT NULL AND COALESCE(t.payout_fee_status, 'unknown') <> 'confirmed')::int AS payout_attempts_without_confirmed_fee
          FROM transactions t
          LEFT JOIN withdrawal_revenue r
            ON r.transaction_id = t.id AND r.status = 'completed'
          WHERE t.type IN ('withdraw','withdrawal')
        `),

        query(`
          WITH successful_purchases AS (
            SELECT t.id, t.reference, ABS(t.amount)::numeric(14,2) AS sale_amount,
              COALESCE(t.provider_cost, p.provider_cost, 0)::numeric(14,2) AS configured_provider_cost,
              COALESCE(t.actual_provider_cost, p.actual_provider_cost)::numeric(14,2) AS actual_provider_cost,
              COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') AS actual_provider_cost_status,
              CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END AS source_type,
              CASE WHEN LOWER(COALESCE(t.type,'')) IN ('data','yello','telecel','at','at_premium') THEN 'data_sale' ELSE 'checker_sale' END AS category
            FROM transactions t
            LEFT JOIN pending_payments p ON p.reference = t.reference
            WHERE LOWER(COALESCE(t.status,'')) = 'success' AND t.amount < 0
              AND (t.reference LIKE 'AMG-BUY-%' OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%' OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
              AND (
                t.reference LIKE 'AMG-BUY-%'
                OR (
                  p.payment_status = 'paid'
                  AND (
                    p.status IN ('delivered','done')
                    OR p.delivery_status = 'delivered'
                  )
                )
              )
          )
          SELECT COUNT(*)::int AS successful_delivered_purchases,
            COALESCE(SUM(s.sale_amount),0)::numeric(14,2) AS delivered_sales,
            COUNT(*) FILTER (WHERE e.id IS NULL)::int AS purchases_missing_revenue_entry,
            COALESCE(SUM(s.sale_amount) FILTER (WHERE e.id IS NULL),0)::numeric(14,2) AS sales_missing_revenue_entry,
            COUNT(*) FILTER (
              WHERE COALESCE(s.actual_provider_cost_status, 'unknown') <> 'confirmed'
                 OR s.actual_provider_cost IS NULL
            )::int AS delivered_purchases_missing_actual_provider_cost,
            COALESCE(SUM(s.actual_provider_cost),0)::numeric(14,2) AS delivered_actual_provider_cost,
            COALESCE(SUM(s.sale_amount) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND s.actual_provider_cost IS NOT NULL
            ),0)::numeric(14,2) AS sales_with_confirmed_actual_provider_cost,
            COALESCE(SUM(s.sale_amount - s.actual_provider_cost) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND s.actual_provider_cost IS NOT NULL
            ),0)::numeric(14,2) AS actual_gross_margin_with_confirmed_cost,
            COUNT(*) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND ec.id IS NULL
            )::int AS purchases_missing_provider_cost_ledger_entry,
            COALESCE(SUM(s.actual_provider_cost) FILTER (
              WHERE s.actual_provider_cost_status = 'confirmed'
                AND ec.id IS NULL
            ),0)::numeric(14,2) AS actual_provider_cost_missing_ledger_amount
          FROM successful_purchases s
          LEFT JOIN business_ledger_entries e
            ON e.source_type = s.source_type AND e.source_id = s.id
           AND e.entry_type = 'revenue' AND e.category = s.category AND e.status = 'posted'
          LEFT JOIN business_ledger_entries ec
            ON ec.source_type = s.source_type AND ec.source_id = s.id
           AND ec.entry_type = 'provider_cost'
           AND ec.category = 'datamart_provider_cost'
           AND ec.status = 'posted'
        `),

        query(`
          SELECT
            COUNT(*)::int AS unresolved_paid_purchase_count,
            COALESCE(SUM(ABS(t.amount)),0)::numeric(14,2) AS customer_amount_awaiting_delivery,
            COUNT(*) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
            )::int AS unresolved_orders_with_confirmed_provider_debit,
            COALESCE(SUM(COALESCE(t.actual_provider_cost, p.actual_provider_cost)) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status) = 'confirmed'
            ),0)::numeric(14,2) AS confirmed_provider_debits_awaiting_delivery,
            COUNT(*) FILTER (
              WHERE COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') <> 'confirmed'
            )::int AS unresolved_orders_missing_actual_cost_evidence
          FROM transactions t
          LEFT JOIN pending_payments p ON p.reference = t.reference
          WHERE t.amount < 0
            AND (
              t.reference LIKE 'AMG-BUY-%'
              OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
              OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
            )
            AND (
              (t.reference LIKE 'AMG-BUY-%' AND t.status IN ('pending','processing'))
              OR (
                p.reference IS NOT NULL
                AND p.payment_status = 'paid'
                AND NOT (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
              )
            )
        `),

        query(`
          SELECT
            COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_expense_count,
            COALESCE(SUM(amount) FILTER (WHERE status = 'paid'),0)::numeric(14,2) AS paid_expense_total,
            COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_expense_count,
            COALESCE(SUM(amount) FILTER (WHERE status = 'pending'),0)::numeric(14,2) AS pending_expense_total,
            COUNT(*) FILTER (WHERE status = 'paid' AND cash_account_id IS NULL)::int AS paid_expenses_without_cash_account
          FROM business_expenses
        `),

        query(`
          SELECT
            COALESCE((SELECT SUM(service_fee) FROM withdrawal_revenue WHERE status = 'completed'),0)::numeric(14,2) AS withdrawal_service_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'withdrawal' AND entry_type = 'revenue' AND category = 'withdrawal_service_fee' AND status = 'posted'),0)::numeric(14,2) AS withdrawal_service_fees_posted,
            COALESCE((SELECT SUM(payout_fee) FROM transactions WHERE payout_fee_status = 'confirmed'),0)::numeric(14,2) AS payout_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'withdrawal_payout' AND entry_type = 'expense' AND category = 'paystack_withdrawal_transfer_fee' AND status = 'posted'),0)::numeric(14,2) AS payout_fees_posted,
            COALESCE((SELECT SUM(paystack_fee) FROM pending_payments WHERE payment_status = 'paid' AND paystack_fee_status = 'confirmed'),0)::numeric(14,2) AS payment_fees_expected,
            COALESCE((SELECT SUM(amount) FROM business_ledger_entries WHERE source_type = 'paystack_payment' AND entry_type = 'expense' AND category = 'paystack_payment_processing_fee' AND status = 'posted'),0)::numeric(14,2) AS payment_fees_posted
        `),

        query(`
          SELECT
            COALESCE(SUM(amount) FILTER (WHERE direction = 'credit' AND status = 'posted'),0)::numeric(14,2) AS posted_ledger_credits,
            COALESCE(SUM(amount) FILTER (WHERE direction = 'debit' AND status = 'posted'),0)::numeric(14,2) AS posted_ledger_debits,
            COALESCE(SUM(amount) FILTER (WHERE entry_type = 'revenue' AND status = 'posted'),0)::numeric(14,2) AS posted_revenue,
            COALESCE(SUM(amount) FILTER (WHERE entry_type IN ('expense','provider_cost') AND status = 'posted'),0)::numeric(14,2) AS posted_costs_and_expenses,
            COUNT(*) FILTER (WHERE status = 'posted' AND cash_account_id IS NULL)::int AS posted_entries_not_assigned_to_cash_account
          FROM business_ledger_entries
        `),

        query(`
          SELECT a.id, a.account_name, a.account_type, a.provider, a.currency,
            a.opening_balance::numeric(14,2) AS opening_balance,
            (a.opening_balance
              + COALESCE((SELECT SUM(m.amount) FROM business_cash_movements m WHERE m.to_account_id = a.id AND m.status = 'completed'),0)
              - COALESCE((SELECT SUM(m.amount) FROM business_cash_movements m WHERE m.from_account_id = a.id AND m.status = 'completed'),0)
              - COALESCE((
                  SELECT SUM(e.amount)
                  FROM business_expenses e
                  WHERE e.cash_account_id = a.id
                    AND e.status = 'paid'
                    AND NOT EXISTS (
                      SELECT 1
                      FROM business_ledger_entries le
                      WHERE le.source_type = 'business_expense'
                        AND le.source_id = e.id
                        AND le.entry_type = 'expense'
                        AND le.status = 'posted'
                    )
                ),0)
              + COALESCE((SELECT SUM(CASE WHEN l.direction = 'credit' THEN l.amount ELSE -l.amount END) FROM business_ledger_entries l WHERE l.cash_account_id = a.id AND l.status = 'posted'),0)
            )::numeric(14,2) AS book_balance
          FROM business_cash_accounts a WHERE a.active = true ORDER BY a.account_name
        `)
      ]);

    let livePaystackBalance = {
      available: false,
      currency: 'GHS',
      error: 'Live Paystack balance is unavailable.',
    };

    try {
      const balance = await paystackGetBalance('GHS');
      const paystackBookAccount = cashAccounts.rows.find(account =>
        String(account.provider || '').toLowerCase().includes('paystack') ||
        String(account.account_name || '').toLowerCase().includes('paystack')
      );

      livePaystackBalance = {
        available: true,
        currency: 'GHS',
        availableBalance: balance.balanceGHS,
        bookBalance: paystackBookAccount
          ? Number(paystackBookAccount.book_balance)
          : null,
        varianceVsBookBalance: paystackBookAccount
          ? Number((balance.balanceGHS - Number(paystackBookAccount.book_balance)).toFixed(2))
          : null,
        matchedCashAccountId: paystackBookAccount?.id || null,
        note: 'Live available merchant balance from Paystack. A difference from the book balance means cash movements/opening balances need reconciliation.',
      };
    } catch (balanceError) {
      console.error('Live Paystack balance lookup failed:', balanceError.message);
      livePaystackBalance.error = 'Could not retrieve the live Paystack merchant balance.';
    }

    return res.json({
      success: true, currency: 'GHS', asOf: new Date().toISOString(),
      livePaystackBalance,
      customerWallets: wallet.rows[0],
      walletFundingReconciliation: {
        ...walletFunding.rows[0],
        amountVariance: Number(walletFunding.rows[0].verified_wallet_topup_amount || 0) -
          Number(walletFunding.rows[0].recorded_wallet_deposit_amount || 0),
        countVariance: Number(walletFunding.rows[0].verified_wallet_topups || 0) -
          Number(walletFunding.rows[0].recorded_wallet_deposits || 0),
      },
      paystackCollections: {
        ...payments.rows[0],
        configuredFeeEstimateRate: AMG_PAYMENT_FEE_ESTIMATE_RATE,
        feeVariance: Number(payments.rows[0].actual_payment_fees || 0) - Number(payments.rows[0].estimated_payment_fees_at_configured_rate || 0),
        feeNote: 'The 2% rate is AMG’s planning estimate only. Actual fees are taken from each Paystack verification response.'
      },
      withdrawals: withdrawals.rows[0],
      servicePurchases: purchases.rows[0],
      pendingPurchases: pendingPurchases.rows[0],
      businessExpenses: businessExpenses.rows[0],
      businessLedger: ledger.rows[0],
      revenueAndFeeLedgerReconciliation: {
        ...ledgerFees.rows[0],
        withdrawalServiceFeeVariance: Number(ledgerFees.rows[0].withdrawal_service_fees_expected || 0) -
          Number(ledgerFees.rows[0].withdrawal_service_fees_posted || 0),
        payoutFeeVariance: Number(ledgerFees.rows[0].payout_fees_expected || 0) -
          Number(ledgerFees.rows[0].payout_fees_posted || 0),
        paymentFeeVariance: Number(ledgerFees.rows[0].payment_fees_expected || 0) -
          Number(ledgerFees.rows[0].payment_fees_posted || 0),
      },
      cashAccounts: cashAccounts.rows,
      cashNote: 'Cash-account book balances use recorded opening balances, completed internal cash movements, paid expenses not already posted to the ledger, and assigned posted ledger entries. They are not live bank or provider balances. Business expenses are shown separately because their integration into the P&L ledger must be reconciled before combining totals.'
    });
  } catch (error) {
    console.error('Finance reconciliation:', error.message);
    return res.status(500).json({ success: false, error: 'Could not build the finance reconciliation report.' });
  }
});

// --------------------------------------------------
// IDEMPOTENT BACKFILL FOR DELIVERED SERVICE PURCHASES
// --------------------------------------------------

router.post('/finance/reconcile/purchase-ledger', async (req, res) => {
  const requestedLimit = Number(req.body?.limit || 250);
  const limit = Number.isFinite(requestedLimit) ? Math.min(500, Math.max(1, Math.floor(requestedLimit))) : 250;
  const confirm = req.body?.confirm === true;

  try {
    const result = await withTransaction(async client => {
      const missing = await client.query(`
        SELECT t.id, t.user_id, t.type, t.title, t.subtitle, t.reference,
          t.amount, t.provider_cost, t.actual_provider_cost, t.actual_provider_cost_status, t.purchase_network,
          p.network AS pending_network, p.provider_cost AS pending_provider_cost, p.actual_provider_cost AS pending_actual_provider_cost, p.actual_provider_cost_status AS pending_actual_provider_cost_status, p.bundle
        FROM transactions t
        LEFT JOIN pending_payments p ON p.reference = t.reference
        WHERE LOWER(COALESCE(t.status,'')) = 'success' AND t.amount < 0
          AND (t.reference LIKE 'AMG-BUY-%' OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%' OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
          AND (
            t.reference LIKE 'AMG-BUY-%'
            OR (
              p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
            )
          )
          AND (
            NOT EXISTS (
              SELECT 1 FROM business_ledger_entries e
              WHERE e.source_type = CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
                AND e.source_id = t.id AND e.entry_type = 'revenue'
                AND e.category = CASE WHEN LOWER(COALESCE(t.type,'')) IN ('data','yello','telecel','at','at_premium') THEN 'data_sale' ELSE 'checker_sale' END
                AND e.status = 'posted'
            )
            OR (
              COALESCE(t.actual_provider_cost, p.actual_provider_cost, 0) > 0 AND COALESCE(NULLIF(t.actual_provider_cost_status, 'unknown'), p.actual_provider_cost_status, 'unknown') = 'confirmed'
              AND NOT EXISTS (
                SELECT 1 FROM business_ledger_entries ec
                WHERE ec.source_type = CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
                  AND ec.source_id = t.id
                  AND ec.entry_type = 'provider_cost'
                  AND ec.category = 'datamart_provider_cost'
                  AND ec.status = 'posted'
              )
            )
          )
        ORDER BY t.created_at ASC LIMIT $1 FOR UPDATE OF t SKIP LOCKED
      `, [limit]);

      if (!confirm) {
        return {
          dryRun: true,
          scanned: missing.rows.length,
          posted: 0,
          limit,
          candidates: missing.rows.map(row => ({
            transactionId: row.id,
            reference: row.reference,
            service: ['data','yello','telecel','at','at_premium'].includes(
              String(row.type || '').toLowerCase()
            ) ? 'data' : 'checker',
            amount: Math.abs(Number(row.amount)),
            providerCost: row.actual_provider_cost !== null && row.actual_provider_cost !== undefined
              ? Number(row.actual_provider_cost)
              : Number(row.pending_actual_provider_cost || 0),
            configuredProviderCost: row.provider_cost !== null && row.provider_cost !== undefined
              ? Number(row.provider_cost)
              : Number(row.pending_provider_cost || 0),
          })),
        };
      }

      let posted = 0;
      for (const row of missing.rows) {
        const type = String(row.type || '').toLowerCase();
        const service = ['data','yello','telecel','at','at_premium'].includes(type) ? 'data' : 'checker';
        const bundle = row.bundle && typeof row.bundle === 'object' ? row.bundle : {};
        const checkerType = /BECE/i.test(String(row.title || bundle.checkerType || '')) ? 'BECE' : service === 'checker' ? 'WAEC' : null;
        const subtitle = String(row.subtitle || '');
        const phone = subtitle.includes('| To ') ? subtitle.split('| To ').pop().trim() : subtitle.replace(/^To\\s+/i, '').trim();
        const transactionCostStatus = String(row.actual_provider_cost_status || '');
        const providerCostStatus = transactionCostStatus === 'confirmed'
          ? transactionCostStatus
          : String(row.pending_actual_provider_cost_status || transactionCostStatus || 'unknown');
        const providerCost = providerCostStatus === 'confirmed'
          ? (row.actual_provider_cost !== null && row.actual_provider_cost !== undefined
              ? Number(row.actual_provider_cost)
              : Number(row.pending_actual_provider_cost || 0))
          : 0;

        await recordBusinessPurchaseLedger(client, {
          transactionId: row.id, reference: row.reference, userId: row.user_id, service,
          sellingPrice: Math.abs(Number(row.amount)), providerCost,
          network: row.purchase_network || row.pending_network || bundle.network || null,
          checkerType, phone: phone || null,
          sourceType: String(row.reference || '').startsWith('AMG-BUY-') ? 'wallet_purchase' : 'quick_purchase'
        });
        posted += 1;
      }
      return { scanned: missing.rows.length, posted, limit };
    });

    return res.json({
      success: true,
      message: confirm
        ? 'Delivered purchase ledger reconciliation completed.'
        : 'Preview only. Send confirm: true after reviewing the candidate list to post these entries.',
      ...result,
    });
  } catch (error) {
    console.error('Purchase ledger reconciliation:', error.message);
    return res.status(500).json({ success: false, error: 'Could not reconcile delivered purchases into the business ledger.' });
  }
});

// --------------------------------------------------
// PRICES
// --------------------------------------------------

router.get('/prices', async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM service_prices ORDER BY service, bundle_name'
    );

    return res.json({
      success: true,
      prices: result.rows
    });
  } catch (error) {
    console.error('Prices:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load prices'
    });
  }
});

router.post('/prices', async (req, res) => {
  try {
    const { id, agentPrice, quickPrice } = req.body || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        error: 'id required'
      });
    }

    const agent = money(agentPrice);
    const quick = money(quickPrice);

    if (
      !Number.isFinite(agent) || agent < 0 ||
      !Number.isFinite(quick) || quick < 0
    ) {
      return res.status(400).json({
        success: false,
        error: 'Invalid price'
      });
    }

    const result = await query(
      `UPDATE service_prices
       SET agent_price = $1,
           quick_price = $2,
           updated_at = NOW()
       WHERE id = $3
       RETURNING id`,
      [agent, quick, id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Price record not found'
      });
    }

    return res.json({
      success: true,
      message: 'Price updated'
    });
  } catch (error) {
    console.error('Update price:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Price update failed'
    });
  }
});

// --------------------------------------------------
// USERS
// --------------------------------------------------

router.get('/users', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();

    let result;

    if (search) {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         WHERE email ILIKE $1
            OR full_name ILIKE $1
            OR phone ILIKE $1
            OR amg_id ILIKE $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [`%${search}%`]
      );
    } else {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         ORDER BY created_at DESC
         LIMIT 100`
      );
    }

    const users = result.rows.map(u => ({
      id: u.id,
      fullName: u.full_name,
      email: u.email,
      phone: u.phone,
      amgId: u.amg_id,
      balance: Number(u.balance || 0),
      role: u.role,
      blocked: u.blocked,
      createdAt: u.created_at
    }));

    return res.json({
      success: true,
      users
    });
  } catch (error) {
    console.error('Users:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load users'
    });
  }
});

// --------------------------------------------------
// TRANSACTIONS
// --------------------------------------------------

router.get('/transactions', async (req, res) => {
  try {
    const requestedLimit = parseInt(
      req.query.limit || 100,
      10
    );

    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 200)
      : 100;

    const status = String(req.query.status || '').trim();

    let result;

    if (status) {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.status = $1
         ORDER BY t.created_at DESC
         LIMIT $2`,
        [status, limit]
      );
    } else {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         ORDER BY t.created_at DESC
         LIMIT $1`,
        [limit]
      );
    }

    return res.json({
      success: true,
      transactions: result.rows
    });
  } catch (error) {
    console.error('Transactions:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load transactions'
    });
  }
});

// --------------------------------------------------
// WITHDRAWAL LIST
// --------------------------------------------------

router.get('/withdrawals', async (req, res) => {
  try {
    const result = await query(`
      SELECT
        t.*,
        u.full_name,
        u.email,
        u.phone AS customer_phone
      FROM transactions t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.type IN ('withdraw','withdrawal')
      ORDER BY t.created_at DESC
      LIMIT 200
    `);

    return res.json({
      success: true,
      withdrawals: result.rows
    });
  } catch (error) {
    console.error('Withdrawals:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Failed to load withdrawals'
    });
  }
});

// --------------------------------------------------
// APPROVE WITHDRAWAL
// Check Paystack balance BEFORE claiming the withdrawal.
// --------------------------------------------------

router.post('/withdraw/:id/approve', async (req, res) => {
  let withdrawal;

  try {
    const lookup = await query(
      `SELECT
        t.*,
        u.full_name,
        u.email
       FROM transactions t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.id = $1
         AND t.type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!lookup.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const candidate = lookup.rows[0];

    if (candidate.status !== 'pending') {
      return res.status(400).json({
        success: false,
        error: `Withdrawal cannot be approved. Current status: ${candidate.status}`
      });
    }

    const phone = extractPhone(candidate.subtitle);

    if (!phone || !candidate.withdrawal_network) {
      return res.status(400).json({
        success: false,
        error: 'Withdrawal has no valid saved MoMo number or network.'
      });
    }

    const amount = money(
      Math.abs(Number(candidate.amount))
    );

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid withdrawal amount'
      });
    }

    // PAYSTACK BALANCE DIAGNOSTIC.
    // This check happens before the withdrawal is claimed.

    let balanceCheck;

    try {
      balanceCheck = await paystackCheckTransferBalance({
        amountGHS: amount,
        estimatedFeeGHS: ESTIMATED_PAYSTACK_TRANSFER_FEE
      });

      console.log('AMG PAYSTACK BALANCE DIAGNOSTIC:', {
        withdrawalId: candidate.id,
        currency: balanceCheck.currency,
        availableBalanceGHS: balanceCheck.availableBalanceGHS,
        payoutAmountGHS: balanceCheck.payoutAmountGHS,
        estimatedFeeGHS: balanceCheck.estimatedFeeGHS,
        requiredBalanceGHS: balanceCheck.requiredBalanceGHS,
        shortfallGHS: balanceCheck.shortfallGHS,
        sufficient: balanceCheck.sufficient
      });

    } catch (balanceError) {
      console.error(
        'Paystack balance check failed:',
        balanceError.message
      );

      return res.status(503).json({
        success: false,
        error: 'Could not verify AMG Paystack balance. Withdrawal remains pending.',
        diagnostic: balanceError.message
      });
    }

    if (!balanceCheck || balanceCheck.sufficient !== true) {
      return res.status(409).json({
        success: false,
        error: 'Insufficient Paystack merchant balance.',
        status: 'pending',
        availableBalance: balanceCheck?.availableBalanceGHS ?? null,
        payoutAmount: amount,
        estimatedTransferFee: ESTIMATED_PAYSTACK_TRANSFER_FEE,
        requiredBalance: balanceCheck?.requiredBalanceGHS ?? null,
        shortfall: balanceCheck?.shortfallGHS ?? null,
        currency: balanceCheck?.currency ?? 'GHS'
      });
    }

    // Claim the withdrawal only after the balance check.

    withdrawal = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          t.*,
          u.full_name,
          u.email
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.id = $1
           AND t.type IN ('withdraw','withdrawal')
         FOR UPDATE OF t`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = result.rows[0];

      if (txn.status !== 'pending') {
        const error = new Error(
          `Withdrawal is no longer pending. Current status: ${txn.status}`
        );
        error.status = 409;
        throw error;
      }

      const payoutReference =
        txn.payout_reference ||
        `amg-payout-${crypto.randomUUID()}`;

      await client.query(
        `UPDATE transactions
         SET status = 'processing',
             payout_reference = $1,
             processed_by = $2,
             processed_at = NOW(),
             admin_note = 'Admin approved after Paystack balance check. Preparing payout.'
         WHERE id = $3`,
        [payoutReference, req.user.id, txn.id]
      );

      return {
        ...txn,
        phone: extractPhone(txn.subtitle),
        amount: money(Math.abs(Number(txn.amount))),
        payout_reference: payoutReference
      };
    });

  } catch (error) {
    return routeError(
      res,
      error,
      'Could not prepare withdrawal approval'
    );
  }

  // From this point, we distinguish between:
  // A. No transfer request was submitted.
  // B. A transfer request was submitted and its result may be uncertain.

  let transferRequestStarted = false;

  try {
    const recipient = await paystackCreateMomoRecipient({
      name: withdrawal.full_name || 'AMG Customer',
      phone: withdrawal.phone,
      network: withdrawal.withdrawal_network,
      email: withdrawal.email
    });

    if (!recipient?.recipientCode) {
      throw new Error(
        'Paystack did not return a valid Mobile Money recipient code.'
      );
    }

    await query(
      `UPDATE transactions
       SET payout_recipient_code = $1
       WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
      [
        recipient.recipientCode,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    // Set this BEFORE calling Paystack.
    // If the request times out, the result is uncertain.

    transferRequestStarted = true;

    const transfer = await paystackTransfer({
      amountGHS: withdrawal.amount,
      recipientCode: recipient.recipientCode,
      reference: withdrawal.payout_reference,
      reason: `AMG withdrawal ${withdrawal.reference || withdrawal.id}`
    });

    const transferIdentityError = validatePaystackPayoutIdentity(
      transfer,
      withdrawal
    );

    if (transferIdentityError) {
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack returned a payout with mismatched identity: ${transferIdentityError} Verify the saved reference before taking further action.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: 'Paystack returned payout details that do not match this withdrawal. The withdrawal remains processing and has not been marked completed or refunded.',
        status: 'processing',
        payoutReference: withdrawal.payout_reference
      });
    }

    const transferStatus = normalizePaystackStatus(
      transfer.transferStatus
    );

    if (transfer.transferCode) {
      await query(
        `UPDATE transactions
         SET payout_transfer_code = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          transfer.transferCode,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );
    }

    if (transferStatus === 'otp') {
      if (!transfer.transferCode) {
        await query(
          `UPDATE transactions
           SET admin_note = $1
           WHERE id = $2
             AND status = 'processing'
             AND payout_reference = $3`,
          [
            'Paystack requires OTP, but no transfer code was returned. Verify the existing payout before taking further action.',
            withdrawal.id,
            withdrawal.payout_reference
          ]
        );

        return res.status(502).json({
          success: false,
          message: 'Paystack requires OTP but did not return a transfer code. Verify this payout before retrying.',
          status: 'processing',
          payoutReference: withdrawal.payout_reference
        });
      }

      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack requires OTP confirmation.'
         WHERE id = $1
           AND status = 'processing'
           AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack requires OTP confirmation.',
        status: 'otp_required',
        payoutReference: withdrawal.payout_reference
      });
    }

    // The transfer initiation response is not the final settlement record.
    // Verify the saved reference before marking it completed or failed, and
    // use this response for the provider-reported fee.
    const verifiedPayout = await paystackVerifyTransfer(
      withdrawal.payout_reference
    );

    const verifiedIdentityError = validatePaystackPayoutIdentity(
      verifiedPayout,
      withdrawal
    );

    if (verifiedIdentityError) {
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack verify-transfer identity mismatch: ${verifiedIdentityError} Keep this withdrawal in processing and reconcile the saved reference.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: 'Paystack verification did not match this withdrawal. It remains processing and has not been completed or refunded.',
        status: 'processing',
        payoutReference: withdrawal.payout_reference
      });
    }

    await recordVerifiedPayoutFee(withdrawal, verifiedPayout);

    const verifiedStatus = normalizePaystackStatus(
      verifiedPayout.transferStatus
    );

    if (verifiedStatus === 'otp') {
      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack requires OTP confirmation after transfer verification.'
         WHERE id = $1
           AND status = 'processing'
           AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack requires OTP confirmation.',
        status: 'otp_required',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (verifiedStatus === 'success') {
      await completeWithdrawal(
        withdrawal,
        'Paystack verify-transfer confirmed successful payout.',
        verifiedPayout
      );

      return res.json({
        success: true,
        message: 'Paystack verified the successful withdrawal payout.',
        status: 'completed',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (isFailedPayout(verifiedStatus)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND status = 'processing'
           AND payout_reference = $3`,
        [
          `Paystack verify-transfer confirmed ${verifiedStatus}. Review before refunding.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: `Paystack verified ${verifiedStatus}. Review the payout before refunding.`,
        status: 'payout_failed',
        payoutReference: withdrawal.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
      [
        `Paystack verify-transfer status: ${verifiedStatus || 'unknown'}. Awaiting final confirmation.`,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'Payout submitted. Awaiting Paystack confirmation.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });

  } catch (error) {
    console.error('Paystack payout error:', error.message);

    // If paystackTransfer() was never called, no payout was submitted.
    // It is safe to restore the withdrawal to pending.

    if (!transferRequestStarted) {
      try {
        const restored = await restoreUnsubmittedWithdrawal(
          withdrawal
        );

        if (restored.rowCount === 1) {
          return res.status(502).json({
            success: false,
            message: 'Paystack recipient preparation failed. No payout transfer was submitted. The withdrawal has been restored to pending.',
            status: 'pending'
          });
        }

        return res.status(409).json({
          success: false,
          message: 'No transfer request was submitted, but the withdrawal could not be safely restored. Check its current status before taking action.',
          status: 'processing'
        });

      } catch (restoreError) {
        console.error(
          'Could not restore unsubmitted withdrawal:',
          restoreError.message
        );

        return res.status(502).json({
          success: false,
          message: 'No transfer request was submitted, but the database could not restore the withdrawal. Check its status before taking action.',
          status: 'processing'
        });
      }
    }

    // Once the transfer request has started, never reset to pending.
    // The transfer may have reached Paystack even if the request timed out.

    await query(
      `UPDATE transactions
       SET admin_note = 'Payout result is uncertain. Verify the existing Paystack reference before taking further action.'
       WHERE id = $1
         AND status = 'processing'
         AND payout_reference = $2`,
      [withdrawal.id, withdrawal.payout_reference]
    ).catch(updateError => {
      console.error(
        'Could not save payout note:',
        updateError.message
      );
    });

    return res.status(502).json({
      success: false,
      message: 'Payout result is uncertain. Do not approve again. Use Verify Payout.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });
  }
});

// --------------------------------------------------
// FINALIZE PAYSTACK OTP TRANSFER
// --------------------------------------------------

router.post('/withdraw/:id/finalize', async (req, res) => {
  const otp = String(req.body?.otp || '').trim();

  if (!/^\d{4,8}$/.test(otp)) {
    return res.status(400).json({
      success: false,
      error: 'Enter a valid Paystack OTP.'
    });
  }

  let txn;

  try {
    txn = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          id,
          status,
          payout_reference,
          payout_transfer_code,
          admin_note,
          amount
         FROM transactions
         WHERE id = $1
           AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found.');
        error.status = 404;
        throw error;
      }

      const row = result.rows[0];

      if (
        row.status !== 'processing' ||
        !row.payout_reference ||
        !row.payout_transfer_code
      ) {
        const error = new Error(
          'This withdrawal does not have a valid OTP-required Paystack transfer.'
        );
        error.status = 400;
        throw error;
      }

      const note = String(row.admin_note || '');

      // Never resubmit an OTP when a previous submission may
      // still be processing or has an uncertain result.

      if (
        note.includes('OTP finalization is currently being submitted') ||
        note.includes('OTP submitted.') ||
        note.includes('OTP submission result is uncertain')
      ) {
        const error = new Error(
          'An OTP submission has already been attempted. Verify the existing payout before attempting anything else.'
        );
        error.status = 409;
        throw error;
      }

      await client.query(
        `UPDATE transactions
         SET admin_note = 'OTP finalization is currently being submitted. Verify payout before retrying.'
         WHERE id = $1`,
        [row.id]
      );

      return row;
    });
  } catch (error) {
    return routeError(
      res,
      error,
      'Could not prepare OTP finalization.'
    );
  }

  try {
    await paystackFinalizeTransfer({
      transferCode: txn.payout_transfer_code,
      otp
    });

    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const identityError = validatePaystackPayoutIdentity(verified, txn);
    if (identityError) {
      // Preserve the no-resubmit guard, but clear the temporary "submitting"
      // marker so a later verify-only attempt can re-check the saved payout.
      await query(
        `UPDATE transactions
         SET admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status = 'processing'`,
        [
          `OTP submission result is uncertain. Paystack verification identity mismatch: ${identityError} Do not resubmit the OTP; verify the saved payout again.`,
          txn.id,
          txn.payout_reference
        ]
      ).catch(updateError => {
        console.error('Could not save OTP verification mismatch:', updateError.message);
      });

      return res.status(502).json({
        success: false,
        error: `Paystack payout verification did not match this withdrawal: ${identityError}`,
        status: 'processing',
        payoutReference: txn.payout_reference
      });
    }

    await recordVerifiedPayoutFee(txn, verified);

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await completeWithdrawal(
        txn,
        'Paystack verification confirmed successful payout after OTP finalization.',
        verified
      );

      return res.json({
        success: true,
        message: 'OTP accepted and Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status = 'processing'`,
        [
          `Paystack verification after OTP returned: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
         AND payout_reference = $3
         AND status = 'processing'`,
      [
        `OTP submitted. Paystack status: ${status}. Verify the existing payout before any further OTP attempt.`,
        txn.id,
        txn.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'OTP submitted. Paystack has not confirmed a final result yet. Verify the payout before attempting anything else.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('OTP finalization error:', error.message);

    await query(
      `UPDATE transactions
       SET admin_note = 'OTP submission result is uncertain. Verify Paystack before retrying.'
       WHERE id = $1
         AND payout_reference = $2
         AND status = 'processing'`,
      [txn.id, txn.payout_reference]
    ).catch(updateError => {
      console.error(
        'Could not save OTP note:',
        updateError.message
      );
    });

    return res.status(502).json({
      success: false,
      error: 'OTP submission result is uncertain. Verify the existing Paystack payout.',
      status: 'processing',
      payoutReference: txn.payout_reference
    });
  }
});

// --------------------------------------------------
// VERIFY AN EXISTING PAYSTACK PAYOUT
// Never creates another transfer.
// --------------------------------------------------

router.post('/withdraw/:id/verify', async (req, res) => {
  try {
    const result = await query(
      `SELECT
        id,
        status,
        payout_reference,
        admin_note,
        amount
       FROM transactions
       WHERE id = $1
         AND type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const txn = result.rows[0];

    if (!txn.payout_reference) {
      return res.status(400).json({
        success: false,
        error: 'No Paystack payout reference exists.'
      });
    }

    if (
      !['processing', 'payout_failed'].includes(txn.status)
    ) {
      return res.status(400).json({
        success: false,
        error: `Cannot verify withdrawal with status ${txn.status}`
      });
    }

    if (
      String(txn.admin_note || '').includes(
        'OTP finalization is currently being submitted'
      )
    ) {
      return res.status(409).json({
        success: false,
        error: 'OTP finalization is currently being submitted. Wait before verifying again.'
      });
    }

    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const identityError = validatePaystackPayoutIdentity(verified, txn);
    if (identityError) {
      return res.status(502).json({
        success: false,
        error: `Paystack payout verification did not match this withdrawal: ${identityError}`,
        status: 'processing',
        payoutReference: txn.payout_reference
      });
    }

    await recordVerifiedPayoutFee(txn, verified);

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await completeWithdrawal(
        txn,
        'Paystack verification confirmed successful payout.',
        verified
      );

      return res.json({
        success: true,
        message: 'Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
           AND payout_reference = $3
           AND status IN ('processing','payout_failed')`,
        [
          `Paystack verification result: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    if (status === 'otp') {
      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack still reports OTP required. Do not resubmit until the existing payout has been reviewed.'
         WHERE id = $1
           AND payout_reference = $2
           AND status = 'processing'`,
        [txn.id, txn.payout_reference]
      );
    }

    return res.json({
      success: true,
      message: 'Paystack has not confirmed a final result yet.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('Payout verification:', error.message);

    return res.status(502).json({
      success: false,
      error: 'Could not verify payout. Do not submit another transfer.'
    });
  }
});

// --------------------------------------------------
// REJECT PENDING OR VERIFIED-FAILED WITHDRAWAL AND REFUND
// --------------------------------------------------

router.post('/withdraw/:id/reject', async (req, res) => {
  try {
    const candidateResult = await query(
      `SELECT *
       FROM transactions
       WHERE id = $1
         AND type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!candidateResult.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const candidate = candidateResult.rows[0];
    let verifiedPayout = null;
    let verifiedFailureStatus = null;

    if (candidate.status === 'payout_failed') {
      if (!candidate.payout_reference) {
        return res.status(409).json({
          success: false,
          error: 'A failed payout without a saved Paystack reference cannot be refunded automatically.'
        });
      }

      verifiedPayout = await paystackVerifyTransfer(candidate.payout_reference);
      const identityError = validatePaystackPayoutIdentity(
        verifiedPayout,
        candidate
      );

      if (identityError) {
        return res.status(409).json({
          success: false,
          error: `Refund blocked because Paystack verification did not match this withdrawal: ${identityError}`
        });
      }

      verifiedFailureStatus = normalizePaystackStatus(
        verifiedPayout.transferStatus
      );

      if (!isFailedPayout(verifiedFailureStatus)) {
        return res.status(409).json({
          success: false,
          error: `Refund blocked. Paystack currently reports "${verifiedFailureStatus || 'unknown'}", not a confirmed terminal failure.`
        });
      }
    } else if (candidate.status !== 'pending') {
      return res.status(400).json({
        success: false,
        error: `Only an unsubmitted pending withdrawal or a freshly verified failed payout can be refunded. Current status: ${candidate.status}`
      });
    }

    const result = await withTransaction(async client => {
      const withdrawalResult = await client.query(
        `SELECT *
         FROM transactions
         WHERE id = $1
           AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!withdrawalResult.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = withdrawalResult.rows[0];

      if (candidate.status === 'pending') {
        if (txn.status !== 'pending' || txn.payout_reference) {
          const error = new Error(
            'Withdrawal is no longer an unsubmitted pending request. No refund was made.'
          );
          error.status = 409;
          throw error;
        }
      } else {
        if (
          txn.status !== 'payout_failed' ||
          txn.payout_reference !== candidate.payout_reference
        ) {
          const error = new Error(
            'Payout state changed while verification was running. No refund was made.'
          );
          error.status = 409;
          throw error;
        }

        const identityError = validatePaystackPayoutIdentity(
          verifiedPayout,
          txn
        );
        const currentPaystackStatus = normalizePaystackStatus(
          verifiedPayout?.transferStatus
        );

        if (identityError || !isFailedPayout(currentPaystackStatus)) {
          const error = new Error(
            identityError ||
            'Paystack no longer confirms a terminal failed payout. No refund was made.'
          );
          error.status = 409;
          throw error;
        }

        await recordPaystackWithdrawalFee(client, {
          transactionId: txn.id,
          payoutReference: txn.payout_reference,
          feePesewas: verifiedPayout.feeChargedPesewas,
          transferStatus: verifiedPayout.transferStatus,
          createdBy: req.user.id,
        });
      }

      const principal = money(Math.abs(Number(txn.amount)));
      const fee = money(txn.withdrawal_fee || 0);
      const refundAmount = money(principal + fee);

      if (
        !Number.isFinite(principal) ||
        !Number.isFinite(fee) ||
        !Number.isFinite(refundAmount) ||
        principal <= 0 ||
        fee < 0 ||
        refundAmount <= 0
      ) {
        throw new Error('Invalid withdrawal refund amount');
      }

      const userResult = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + $1
         WHERE id = $2
         RETURNING balance`,
        [refundAmount, txn.user_id]
      );

      if (!userResult.rows.length) {
        throw new Error('Customer wallet not found');
      }

      const expectedStatus = candidate.status === 'pending'
        ? 'pending'
        : 'payout_failed';

      const adminNote = candidate.status === 'pending'
        ? 'Rejected by admin before payout submission. Principal and recorded withdrawal fee refunded.'
        : `Paystack freshly verified payout status "${verifiedFailureStatus}". Principal and recorded withdrawal fee refunded.`;

      const updateResult = await client.query(
        `UPDATE transactions
         SET status = 'rejected',
             processed_by = $1,
             processed_at = NOW(),
             admin_note = $2
         WHERE id = $3
           AND status = $4
           AND payout_reference IS NOT DISTINCT FROM $5`,
        [
          req.user.id,
          adminNote,
          txn.id,
          expectedStatus,
          candidate.status === 'pending' ? null : candidate.payout_reference
        ]
      );

      if (updateResult.rowCount !== 1) {
        throw new Error(
          'Withdrawal status changed before refund completion.'
        );
      }

      return {
        principal,
        fee,
        refundAmount,
        balance: Number(userResult.rows[0].balance)
      };
    });

    return res.json({
      success: true,
      message: 'Withdrawal rejected and wallet refunded.',
      refunded: result.refundAmount,
      principalRefunded: result.principal,
      feeRefunded: result.fee,
      balance: result.balance
    });
  } catch (error) {
    return routeError(
      res,
      error,
      'Withdrawal rejection and refund failed.'
    );
  }
});

// --------------------------------------------------
// BLOCK / UNBLOCK USERS
// --------------------------------------------------

router.post('/users/:id/block', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot block yourself'
      });
    }

    const result = await query(
      'UPDATE users SET blocked = true WHERE id = $1 RETURNING id',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: 'User suspended'
    });
  } catch (error) {
    console.error('Block user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Block failed'
    });
  }
});

router.post('/users/:id/unblock', async (req, res) => {
  try {
    const result = await query(
      'UPDATE users SET blocked = false WHERE id = $1 RETURNING id',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: 'User unsuspended'
    });
  } catch (error) {
    console.error('Unblock user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Unblock failed'
    });
  }
});

// --------------------------------------------------
// RESET PASSWORD
// --------------------------------------------------

router.post('/users/:id/reset-password', async (req, res) => {
  try {
    const newPassword = req.body?.newPassword;

    if (
      typeof newPassword !== 'string' ||
      newPassword.length < 6
    ) {
      return res.status(400).json({
        success: false,
        error: 'New password must be at least 6 characters'
      });
    }

    const result = await query(
      'SELECT id, email, role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    if (
      result.rows[0].role === 'admin' &&
      String(result.rows[0].id) !== String(req.user.id)
    ) {
      return res.status(403).json({
        success: false,
        error: 'Cannot reset another admin password'
      });
    }

const hashed = await hashPassword(newPassword);

    await query(
      'UPDATE users SET password = $1 WHERE id = $2',
      [hashed, req.params.id]
    );

    return res.json({
      success: true,
      message: `Password reset for ${result.rows[0].email}.`
    });
  } catch (error) {
    console.error('Password reset:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Reset failed'
    });
  }
});

// --------------------------------------------------
// ADJUST BALANCE
// --------------------------------------------------

router.post('/users/:id/adjust-balance', async (req, res) => {
  try {
    const { amount, type, reason } = req.body || {};

    const amt = money(amount);

    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Amount must be greater than zero'
      });
    }

    if (!['add', 'subtract'].includes(type)) {
      return res.status(400).json({
        success: false,
        error: 'Adjustment type must be add or subtract'
      });
    }

    const delta = type === 'subtract' ? -amt : amt;

    const adjustmentReason =
      String(reason || 'Admin adjustment').trim().slice(0, 250);

    const updatedBalance = await withTransaction(async client => {
      const updated = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + $1
         WHERE id = $2
           AND (
             $1 >= 0
             OR COALESCE(balance, 0) + $1 >= 0
           )
         RETURNING id, balance`,
        [delta, req.params.id]
      );

      if (!updated.rows.length) {
        const exists = await client.query(
          'SELECT id FROM users WHERE id = $1',
          [req.params.id]
        );

        if (!exists.rows.length) {
          throw new Error('User not found');
        }

        const error = new Error(
          'Insufficient wallet balance for this deduction.'
        );
        error.status = 400;
        throw error;
      }

      await client.query(
        `INSERT INTO transactions
         (id, user_id, type, title, amount, status, created_at)
         VALUES ($1,$2,$3,$4,$5,'completed',NOW())`,
        [
          'adj-' + crypto.randomUUID(),
          req.params.id,
          'adjustment',
          adjustmentReason,
          delta
        ]
      );

      return Number(updated.rows[0].balance);
    });

    return res.json({
      success: true,
      message: `Balance ${type === 'subtract' ? 'reduced' : 'added'} by GH₵${amt.toFixed(2)}`,
      balance: updatedBalance
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        success: false,
        error: error.message
      });
    }

    console.error('Adjust balance:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Adjust failed'
    });
  }
});

// --------------------------------------------------
// PROMOTE AGENT
// --------------------------------------------------

router.post('/users/:id/promote', async (req, res) => {
  try {
    const { tier } = req.body || {};

    if (!['bronze', 'gold', 'diamond'].includes(tier)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid tier'
      });
    }

    const result = await query(
      'UPDATE users SET agent_tier = $1 WHERE id = $2 RETURNING id',
      [tier, req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    return res.json({
      success: true,
      message: `Promoted to ${tier}`
    });
  } catch (error) {
    console.error('Promote user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Promote failed'
    });
  }
});

// --------------------------------------------------
// DELETE USER
// Preserve financial audit history.
//
// Users with financial records cannot be hard-deleted.
// Block the account instead.
// --------------------------------------------------

router.delete('/users/:id', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        error: 'Cannot delete yourself'
      });
    }

    const result = await query(
      'SELECT id, role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    if (result.rows[0].role === 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Cannot delete admin'
      });
    }

    const financialRecords = await query(
      `SELECT
        (
          SELECT COUNT(*)::int
          FROM transactions
          WHERE user_id = $1
        ) AS transactions,
        (
          SELECT COUNT(*)::int
          FROM withdrawal_revenue
          WHERE user_id = $1
        ) AS withdrawal_revenue,
        (
          SELECT COUNT(*)::int
          FROM pending_payments
          WHERE user_id = $1
        ) AS pending_payments`,
      [req.params.id]
    );

    const records = financialRecords.rows[0];

    const hasFinancialHistory =
      Number(records.transactions) > 0 ||
      Number(records.withdrawal_revenue) > 0 ||
      Number(records.pending_payments) > 0;

    if (hasFinancialHistory) {
      return res.status(409).json({
        success: false,
        error: 'This account has financial records and cannot be permanently deleted. Block the account instead to preserve AMG financial audit history.',
        financialHistory: {
          transactions: Number(records.transactions),
          withdrawalRevenue: Number(records.withdrawal_revenue),
          pendingPayments: Number(records.pending_payments)
        }
      });
    }

    await withTransaction(async client => {
      await client.query(
        'DELETE FROM users WHERE id = $1',
        [req.params.id]
      );
    });

    return res.json({
      success: true,
      message: 'User deleted. No financial history was removed.'
    });
  } catch (error) {
    console.error('Delete user:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Delete failed'
    });
  }
});

export default router;
