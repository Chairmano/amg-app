
// backend/lib/db.js
// ONLY job: connect to PostgreSQL, create tables,
// safely migrate existing tables and manage transactions.
//
// Includes:
// - Existing AMG database tables and migrations
// - Withdrawal fee tracking
// - Dedicated AMG withdrawal revenue ledger
// - Duplicate revenue protection
// - Paystack payout cost tracking
// - AMG central business finance ledger
// - Business cash account register
// - Business expenses
// - Business cash transfers and movements

import pg from 'pg';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  console.error('❌ DATABASE_URL is missing');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL
    ? { rejectUnauthorized: false }
    : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('❌ Unexpected PostgreSQL error:', err.message);
});

let initialized = false;
let initPromise = null;

// --------------------------------------------------
// SIMPLE QUERY
// --------------------------------------------------

export async function query(text, params = []) {
  return pool.query(text, params);
}

// --------------------------------------------------
// TRANSACTION HELPER
// --------------------------------------------------

export async function withTransaction(callback) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await callback(client);

    await client.query('COMMIT');

    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// --------------------------------------------------
// DATABASE INITIALIZATION
// --------------------------------------------------

export async function initDB() {
  if (initialized) return;

  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is not configured');
    }

    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      // ==============================================
      // USERS
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          full_name TEXT NOT NULL,
          email TEXT UNIQUE NOT NULL,
          phone TEXT,
          password TEXT NOT NULL,
          amg_id TEXT,
          balance NUMERIC DEFAULT 0,
          total_deposits NUMERIC DEFAULT 0,
          total_spent NUMERIC DEFAULT 0,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      await client.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'user';
      `);

      await client.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS blocked BOOLEAN DEFAULT false;
      `);

      await client.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS agent_tier TEXT DEFAULT 'bronze';
      `);

      await client.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS total_sales NUMERIC DEFAULT 0;
      `);

      // ==============================================
      // TRANSACTIONS
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS transactions (
          id TEXT PRIMARY KEY,
          user_id TEXT REFERENCES users(id),
          type TEXT,
          title TEXT,
          subtitle TEXT,
          reference TEXT,
          amount NUMERIC,
          status TEXT DEFAULT 'success',
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS provider_cost NUMERIC;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS profit NUMERIC;
      `);

      // DataMart reconciliation for wallet purchases.
      // These columns are separate from Paystack references.
      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS provider_reference TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS provider_response JSONB;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS actual_provider_cost NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS provider_reported_price NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS actual_provider_cost_status TEXT NOT NULL DEFAULT 'unknown';
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS actual_provider_cost_source TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS actual_provider_cost_confirmed_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS purchase_network TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS purchase_capacity NUMERIC;
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_provider_reference
        ON transactions(provider_reference);
      `);

      // Secure storage for checker credentials returned by DataMart.
      // The purchasing user is checked by the API before retrieval.
      await client.query(`
        CREATE TABLE IF NOT EXISTS wallet_purchase_details (
          id TEXT PRIMARY KEY,
          transaction_id TEXT NOT NULL UNIQUE
            REFERENCES transactions(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          provider_response JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      // ==============================================
      // WITHDRAWAL TRACKING
      // ==============================================

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS withdrawal_network TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS payout_recipient_code TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS payout_transfer_code TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS payout_reference TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS payout_fee NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS payout_fee_status TEXT NOT NULL DEFAULT 'unknown';
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS payout_fee_confirmed_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS processed_by TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS admin_note TEXT;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS withdrawal_fee NUMERIC;
      `);

      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS withdrawal_total_debit NUMERIC;
      `);

      // ==============================================
      // AMG WITHDRAWAL REVENUE LEDGER
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS withdrawal_revenue (
          id TEXT PRIMARY KEY,

          transaction_id TEXT NOT NULL UNIQUE
            REFERENCES transactions(id),

          user_id TEXT REFERENCES users(id),

          withdrawal_reference TEXT,
          payout_reference TEXT,

          withdrawal_amount NUMERIC(14,2)
            NOT NULL DEFAULT 0,

          service_fee NUMERIC(14,2)
            NOT NULL DEFAULT 0,

          paystack_fee NUMERIC(14,2)
            NOT NULL DEFAULT 0,

          net_profit NUMERIC(14,2)
            NOT NULL DEFAULT 0,

          paystack_fee_status TEXT
            NOT NULL DEFAULT 'estimated',

          status TEXT NOT NULL DEFAULT 'pending',

          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      await client.query(`
        ALTER TABLE withdrawal_revenue
        ADD COLUMN IF NOT EXISTS paystack_fee_confirmed_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE withdrawal_revenue
        ADD COLUMN IF NOT EXISTS paystack_response JSONB;
      `);

      // Preserve any previously verified payout fees in the transaction row
      // so pending/failed payout attempts remain visible in finance reporting.
      await client.query(`
        UPDATE transactions t
        SET payout_fee = r.paystack_fee,
            payout_fee_status = 'confirmed',
            payout_fee_confirmed_at = COALESCE(
              t.payout_fee_confirmed_at,
              r.paystack_fee_confirmed_at
            )
        FROM withdrawal_revenue r
        WHERE r.transaction_id = t.id
          AND r.paystack_fee_status = 'confirmed'
          AND COALESCE(t.payout_fee_status, 'unknown') <> 'confirmed';
      `);

      // ==============================================
      // CENTRAL AMG BUSINESS CASH ACCOUNTS
      // ==============================================

      // These are account records, not actual bank accounts.
      // Balances must only be updated from verified financial
      // movements or reconciled statements.

      await client.query(`
        CREATE TABLE IF NOT EXISTS business_cash_accounts (
          id TEXT PRIMARY KEY,

          account_name TEXT NOT NULL,

          account_type TEXT NOT NULL,

          provider TEXT,

          currency TEXT NOT NULL DEFAULT 'GHS',

          opening_balance NUMERIC(14,2)
            NOT NULL DEFAULT 0,

          active BOOLEAN NOT NULL DEFAULT true,

          notes TEXT,

          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      // Prevent duplicate account names for the same provider.
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS
        idx_business_cash_accounts_unique
        ON business_cash_accounts(account_name, COALESCE(provider, ''));
      `);

      // ==============================================
      // AMG CENTRAL BUSINESS LEDGER
      // ==============================================

      // This is the central accounting record for AMG.
      //
      // Revenue examples:
      // - Data purchase margin
      // - Withdrawal service fees
      // - Other commissions
      //
      // Expense examples:
      // - DataMart costs
      // - Paystack charges
      // - Electricity
      // - Internet
      // - Hosting
      //
      // A posted ledger entry is an accounting record.
      // It does not by itself prove that cash has settled.

      await client.query(`
        CREATE TABLE IF NOT EXISTS business_ledger_entries (
          id TEXT PRIMARY KEY,

          entry_type TEXT NOT NULL,

          category TEXT NOT NULL,

          direction TEXT NOT NULL
            CHECK (direction IN ('credit', 'debit')),

          amount NUMERIC(14,2) NOT NULL
            CHECK (amount >= 0),

          currency TEXT NOT NULL DEFAULT 'GHS',

          source_type TEXT,

          source_id TEXT,

          reference TEXT,

          description TEXT,

          status TEXT NOT NULL DEFAULT 'posted'
            CHECK (status IN (
              'pending',
              'posted',
              'reversed',
              'failed'
            )),

          cash_account_id TEXT
            REFERENCES business_cash_accounts(id),

          metadata JSONB,

          created_by TEXT,

          created_at TIMESTAMPTZ DEFAULT NOW(),

          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      // Unique idempotency key prevents duplicate financial
      // entries for the same source and entry category.
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS
        idx_business_ledger_source_unique
        ON business_ledger_entries(
          source_type,
          source_id,
          entry_type,
          category
        )
        WHERE source_type IS NOT NULL
          AND source_id IS NOT NULL;
      `);

      // ==============================================
      // AMG BUSINESS EXPENSES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS business_expenses (
          id TEXT PRIMARY KEY,

          category TEXT NOT NULL,

          description TEXT NOT NULL,

          amount NUMERIC(14,2) NOT NULL
            CHECK (amount > 0),

          currency TEXT NOT NULL DEFAULT 'GHS',

          payment_method TEXT,

          cash_account_id TEXT
            REFERENCES business_cash_accounts(id),

          payment_reference TEXT,

          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN (
              'pending',
              'paid',
              'cancelled'
            )),

          expense_date TIMESTAMPTZ DEFAULT NOW(),

          paid_at TIMESTAMPTZ,

          created_by TEXT,

          notes TEXT,

          metadata JSONB,

          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      // ==============================================
      // BUSINESS CASH MOVEMENTS
      // ==============================================

      // Used when money moves between Paystack, bank accounts
      // and other registered business cash accounts.

      await client.query(`
        CREATE TABLE IF NOT EXISTS business_cash_movements (
          id TEXT PRIMARY KEY,

          from_account_id TEXT
            REFERENCES business_cash_accounts(id),

          to_account_id TEXT
            REFERENCES business_cash_accounts(id),

          amount NUMERIC(14,2) NOT NULL
            CHECK (amount > 0),

          currency TEXT NOT NULL DEFAULT 'GHS',

          movement_type TEXT NOT NULL,

          reference TEXT,

          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN (
              'pending',
              'completed',
              'failed',
              'reversed'
            )),

          description TEXT,

          metadata JSONB,

          created_by TEXT,

          completed_at TIMESTAMPTZ,

          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      // ==============================================
      // PENDING PAYMENTS
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS pending_payments (
          reference TEXT PRIMARY KEY,
          user_id TEXT,
          email TEXT,
          phone TEXT,
          amount NUMERIC,
          service TEXT,
          bundle JSONB,
          status TEXT DEFAULT 'pending',
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS customer_name TEXT;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS provider_cost NUMERIC;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS profit NUMERIC;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'pending';
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS delivery_status TEXT DEFAULT 'pending';
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS provider_reference TEXT;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS provider_response JSONB;
      `);

      // Keep configured provider_cost separate from provider-confirmed cash debit.
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS actual_provider_cost NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS provider_reported_price NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS actual_provider_cost_status TEXT NOT NULL DEFAULT 'unknown';
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS actual_provider_cost_source TEXT;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS actual_provider_cost_confirmed_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS provider_error TEXT;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      `);

      // Provider-reported Paystack payment processing fee. NULL means
      // unrecorded; paystack_fee_status distinguishes unavailable from zero.
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_fee NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_fee_status TEXT NOT NULL DEFAULT 'unknown';
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_fee_confirmed_at TIMESTAMPTZ;
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_channel TEXT;
      `);

      // Backfill provider charge evidence only where DataMart's reported
      // price agrees with the before/after balance movement. Do not overwrite
      // configured provider_cost or infer an actual charge from price alone.
      await client.query(`
        WITH raw_evidence AS (
          SELECT
            p.reference,
            COALESCE(
              p.provider_response->'data'->>'balanceBefore',
              p.bundle->'provider'->'data'->>'balanceBefore'
            ) AS before_text,
            COALESCE(
              p.provider_response->'data'->>'balanceAfter',
              p.bundle->'provider'->'data'->>'balanceAfter'
            ) AS after_text,
            COALESCE(
              p.provider_response->'data'->>'price',
              p.bundle->'provider'->'data'->>'price'
            ) AS price_text
          FROM pending_payments p
        ),
        parsed AS (
          SELECT reference,
            CASE WHEN before_text ~ '^-?[0-9]+([.][0-9]+)?
      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // Record wallet-purchase provider debits separately from Quick Purchase.
      await client.query(`
        INSERT INTO business_ledger_entries (
          id, entry_type, category, direction, amount, currency,
          source_type, source_id, reference, description, status,
          cash_account_id, metadata, created_at, updated_at
        )
        SELECT
          'provider-cost-' || t.id,
          'provider_cost',
          'datamart_provider_cost',
          'debit',
          t.actual_provider_cost,
          'GHS',
          'wallet_purchase',
          t.id,
          t.reference,
          'DataMart provider debit for wallet purchase; delivery recognition follows provider confirmation.',
          CASE WHEN t.status = 'success' THEN 'posted' ELSE 'pending' END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', t.provider_cost,
            'actualProviderCost', t.actual_provider_cost,
            'reportedProviderPrice', t.provider_reported_price,
            'evidenceSource', t.actual_provider_cost_source,
            'transactionStatus', t.status
          ),
          NOW(),
          NOW()
        FROM transactions t
        WHERE t.reference LIKE 'AMG-BUY-%'
          AND t.actual_provider_cost_status = 'confirmed'
          AND t.actual_provider_cost > 0
          AND t.status <> 'refunded'
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed'
              THEN 'reversed'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW();
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;

              THEN before_text::numeric END AS balance_before,
            CASE WHEN after_text ~ '^-?[0-9]+([.][0-9]+)?
      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;

              THEN after_text::numeric END AS balance_after,
            CASE WHEN price_text ~ '^-?[0-9]+([.][0-9]+)?
      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;

              THEN price_text::numeric END AS reported_price
          FROM raw_evidence
        ),
        evidence AS (
          SELECT reference,
            ROUND(balance_before - balance_after, 2) AS balance_delta,
            ROUND(reported_price, 2) AS reported_price
          FROM parsed
          WHERE balance_before IS NOT NULL AND balance_after IS NOT NULL
        )
        UPDATE pending_payments p
        SET actual_provider_cost = e.balance_delta,
            provider_reported_price = e.reported_price,
            actual_provider_cost_status = 'confirmed',
            actual_provider_cost_source = 'datamart_balance_delta',
            actual_provider_cost_confirmed_at = COALESCE(
              p.actual_provider_cost_confirmed_at, NOW()
            ),
            updated_at = NOW()
        FROM evidence e
        WHERE p.reference = e.reference
          AND p.actual_provider_cost_status <> 'confirmed'
          AND e.balance_delta >= 0
          AND (
            e.reported_price IS NULL
            OR ABS(e.balance_delta - e.reported_price) <= 0.01
          );
      `);

      // Preserve a provider-reported price without falsely calling it a
      // confirmed cash debit when balance movement evidence is absent.
      await client.query(`
        UPDATE pending_payments p
        SET provider_reported_price = COALESCE(
              p.provider_reported_price,
              CASE
                WHEN COALESCE(
                  p.provider_response->'data'->>'price',
                  p.bundle->'provider'->'data'->>'price'
                ) ~ '^-?[0-9]+([.][0-9]+)?
      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;

                THEN COALESCE(
                  p.provider_response->'data'->>'price',
                  p.bundle->'provider'->'data'->>'price'
                )::numeric
              END
            ),
            actual_provider_cost_status = CASE
              WHEN p.actual_provider_cost_status = 'unknown'
                AND COALESCE(
                  p.provider_response->'data'->>'price',
                  p.bundle->'provider'->'data'->>'price'
                ) ~ '^-?[0-9]+([.][0-9]+)?
      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;

              THEN 'reported_only'
              ELSE p.actual_provider_cost_status
            END,
            updated_at = NOW()
        WHERE p.actual_provider_cost_status = 'unknown';
      `);

      // Mirror verified quick-purchase charge evidence onto the matching
      // customer transaction, retaining provider_cost as configured price.
      await client.query(`
        UPDATE transactions t
        SET actual_provider_cost = p.actual_provider_cost,
            provider_reported_price = p.provider_reported_price,
            actual_provider_cost_status = p.actual_provider_cost_status,
            actual_provider_cost_source = p.actual_provider_cost_source,
            actual_provider_cost_confirmed_at = p.actual_provider_cost_confirmed_at,
            provider_reference = CASE
              WHEN NULLIF(p.provider_reference, p.reference) IS NOT NULL
                THEN COALESCE(t.provider_reference, p.provider_reference)
              ELSE t.provider_reference
            END
        FROM pending_payments p
        WHERE p.reference = t.reference
          AND (
            t.actual_provider_cost_status <> p.actual_provider_cost_status
            OR t.actual_provider_cost IS DISTINCT FROM p.actual_provider_cost
            OR (
              t.provider_reference IS NULL
              AND p.provider_reference IS NOT NULL
              AND p.provider_reference <> p.reference
            )
          );
      `);

      // Backfill the same verified balance-delta evidence for wallet purchases.
      // The provider response is evidence only; no customer balance is changed.
      await client.query(`
        WITH raw_evidence AS (
          SELECT
            t.id,
            COALESCE(t.provider_response->'data'->>'balanceBefore') AS before_text,
            COALESCE(t.provider_response->'data'->>'balanceAfter') AS after_text,
            COALESCE(t.provider_response->'data'->>'price') AS price_text
          FROM transactions t
          WHERE t.reference LIKE 'AMG-BUY-%'
        ),
        parsed AS (
          SELECT id,
            CASE WHEN before_text ~ '^-?[0-9]+([.][0-9]+)?
      await client.query(`
        INSERT INTO business_ledger_entries (
          id, entry_type, category, direction, amount, currency,
          source_type, source_id, reference, description, status,
          cash_account_id, metadata, created_at, updated_at
        )
        SELECT
          'provider-cost-' || t.id,
          'provider_cost',
          'datamart_provider_cost',
          'debit',
          p.actual_provider_cost,
          'GHS',
          'quick_purchase',
          t.id,
          t.reference,
          'DataMart provider debit for Quick Purchase; delivery recognition follows provider confirmation.',
          CASE
            WHEN t.status = 'success'
              AND (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
            THEN 'posted'
            ELSE 'pending'
          END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', p.provider_cost,
            'actualProviderCost', p.actual_provider_cost,
            'reportedProviderPrice', p.provider_reported_price,
            'evidenceSource', p.actual_provider_cost_source,
            'paymentStatus', p.payment_status,
            'deliveryStatus', p.delivery_status
          ),
          NOW(),
          NOW()
        FROM pending_payments p
        JOIN transactions t ON t.reference = p.reference
        WHERE p.actual_provider_cost_status = 'confirmed'
          AND p.actual_provider_cost > 0
          AND (
            COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
          )
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed'
              THEN 'reversed'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW();
      `);

      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;
 THEN before_text::numeric END AS balance_before,
            CASE WHEN after_text ~ '^-?[0-9]+([.][0-9]+)?
      await client.query(`
        INSERT INTO business_ledger_entries (
          id, entry_type, category, direction, amount, currency,
          source_type, source_id, reference, description, status,
          cash_account_id, metadata, created_at, updated_at
        )
        SELECT
          'provider-cost-' || t.id,
          'provider_cost',
          'datamart_provider_cost',
          'debit',
          p.actual_provider_cost,
          'GHS',
          'quick_purchase',
          t.id,
          t.reference,
          'DataMart provider debit for Quick Purchase; delivery recognition follows provider confirmation.',
          CASE
            WHEN t.status = 'success'
              AND (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
            THEN 'posted'
            ELSE 'pending'
          END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', p.provider_cost,
            'actualProviderCost', p.actual_provider_cost,
            'reportedProviderPrice', p.provider_reported_price,
            'evidenceSource', p.actual_provider_cost_source,
            'paymentStatus', p.payment_status,
            'deliveryStatus', p.delivery_status
          ),
          NOW(),
          NOW()
        FROM pending_payments p
        JOIN transactions t ON t.reference = p.reference
        WHERE p.actual_provider_cost_status = 'confirmed'
          AND p.actual_provider_cost > 0
          AND (
            COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
          )
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed'
              THEN 'reversed'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW();
      `);

      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;
 THEN after_text::numeric END AS balance_after,
            CASE WHEN price_text ~ '^-?[0-9]+([.][0-9]+)?
      await client.query(`
        INSERT INTO business_ledger_entries (
          id, entry_type, category, direction, amount, currency,
          source_type, source_id, reference, description, status,
          cash_account_id, metadata, created_at, updated_at
        )
        SELECT
          'provider-cost-' || t.id,
          'provider_cost',
          'datamart_provider_cost',
          'debit',
          p.actual_provider_cost,
          'GHS',
          'quick_purchase',
          t.id,
          t.reference,
          'DataMart provider debit for Quick Purchase; delivery recognition follows provider confirmation.',
          CASE
            WHEN t.status = 'success'
              AND (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
            THEN 'posted'
            ELSE 'pending'
          END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', p.provider_cost,
            'actualProviderCost', p.actual_provider_cost,
            'reportedProviderPrice', p.provider_reported_price,
            'evidenceSource', p.actual_provider_cost_source,
            'paymentStatus', p.payment_status,
            'deliveryStatus', p.delivery_status
          ),
          NOW(),
          NOW()
        FROM pending_payments p
        JOIN transactions t ON t.reference = p.reference
        WHERE p.actual_provider_cost_status = 'confirmed'
          AND p.actual_provider_cost > 0
          AND (
            COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
          )
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed'
              THEN 'reversed'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW();
      `);

      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;
 THEN price_text::numeric END AS reported_price
          FROM raw_evidence
        ),
        evidence AS (
          SELECT id,
            ROUND(balance_before - balance_after, 2) AS balance_delta,
            ROUND(reported_price, 2) AS reported_price
          FROM parsed
          WHERE balance_before IS NOT NULL AND balance_after IS NOT NULL
        )
        UPDATE transactions t
        SET actual_provider_cost = e.balance_delta,
            provider_reported_price = e.reported_price,
            actual_provider_cost_status = 'confirmed',
            actual_provider_cost_source = 'datamart_balance_delta',
            actual_provider_cost_confirmed_at = COALESCE(
              t.actual_provider_cost_confirmed_at, NOW()
            )
        FROM evidence e
        WHERE t.id = e.id
          AND t.actual_provider_cost_status <> 'confirmed'
          AND e.balance_delta >= 0
          AND (
            e.reported_price IS NULL
            OR ABS(e.balance_delta - e.reported_price) <= 0.01
          );
      `);

      await client.query(`
        UPDATE transactions t
        SET provider_reported_price = COALESCE(
              t.provider_reported_price,
              CASE
                WHEN t.provider_response->'data'->>'price' ~ '^-?[0-9]+([.][0-9]+)?
      await client.query(`
        INSERT INTO business_ledger_entries (
          id, entry_type, category, direction, amount, currency,
          source_type, source_id, reference, description, status,
          cash_account_id, metadata, created_at, updated_at
        )
        SELECT
          'provider-cost-' || t.id,
          'provider_cost',
          'datamart_provider_cost',
          'debit',
          p.actual_provider_cost,
          'GHS',
          'quick_purchase',
          t.id,
          t.reference,
          'DataMart provider debit for Quick Purchase; delivery recognition follows provider confirmation.',
          CASE
            WHEN t.status = 'success'
              AND (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
            THEN 'posted'
            ELSE 'pending'
          END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', p.provider_cost,
            'actualProviderCost', p.actual_provider_cost,
            'reportedProviderPrice', p.provider_reported_price,
            'evidenceSource', p.actual_provider_cost_source,
            'paymentStatus', p.payment_status,
            'deliveryStatus', p.delivery_status
          ),
          NOW(),
          NOW()
        FROM pending_payments p
        JOIN transactions t ON t.reference = p.reference
        WHERE p.actual_provider_cost_status = 'confirmed'
          AND p.actual_provider_cost > 0
          AND (
            COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
          )
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed'
              THEN 'reversed'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW();
      `);

      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;

                THEN (t.provider_response->'data'->>'price')::numeric
              END
            ),
            actual_provider_cost_status = CASE
              WHEN t.actual_provider_cost_status = 'unknown'
                AND t.provider_response->'data'->>'price' ~ '^-?[0-9]+([.][0-9]+)?
      await client.query(`
        INSERT INTO business_ledger_entries (
          id, entry_type, category, direction, amount, currency,
          source_type, source_id, reference, description, status,
          cash_account_id, metadata, created_at, updated_at
        )
        SELECT
          'provider-cost-' || t.id,
          'provider_cost',
          'datamart_provider_cost',
          'debit',
          p.actual_provider_cost,
          'GHS',
          'quick_purchase',
          t.id,
          t.reference,
          'DataMart provider debit for Quick Purchase; delivery recognition follows provider confirmation.',
          CASE
            WHEN t.status = 'success'
              AND (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
            THEN 'posted'
            ELSE 'pending'
          END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', p.provider_cost,
            'actualProviderCost', p.actual_provider_cost,
            'reportedProviderPrice', p.provider_reported_price,
            'evidenceSource', p.actual_provider_cost_source,
            'paymentStatus', p.payment_status,
            'deliveryStatus', p.delivery_status
          ),
          NOW(),
          NOW()
        FROM pending_payments p
        JOIN transactions t ON t.reference = p.reference
        WHERE p.actual_provider_cost_status = 'confirmed'
          AND p.actual_provider_cost > 0
          AND (
            COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
          )
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed'
              THEN 'reversed'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW();
      `);

      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;

              THEN 'reported_only'
              ELSE t.actual_provider_cost_status
            END
        WHERE t.reference LIKE 'AMG-BUY-%'
          AND t.actual_provider_cost_status = 'unknown';
      `);

      // realized profit is gross margin from the verified actual provider debit.
      // Pending purchases must not carry a realized profit figure.
      await client.query(`
        UPDATE transactions
        SET profit = CASE
          WHEN status = 'success'
            AND actual_provider_cost_status = 'confirmed'
            AND actual_provider_cost IS NOT NULL
          THEN ROUND(ABS(amount) - actual_provider_cost, 2)
          ELSE NULL
        END
        WHERE amount < 0
          AND (
            reference LIKE 'AMG-BUY-%'
            OR COALESCE(title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(subtitle,'') ILIKE 'Quick Purchase:%'
          );
      `);

      await client.query(`
        UPDATE pending_payments
        SET profit = CASE
          WHEN payment_status = 'paid'
            AND (status IN ('delivered','done') OR delivery_status = 'delivered')
            AND actual_provider_cost_status = 'confirmed'
            AND actual_provider_cost IS NOT NULL
          THEN ROUND(amount - actual_provider_cost, 2)
          ELSE NULL
        END
        WHERE LOWER(COALESCE(service,'')) IN ('data','checker');
      `);

      // Create or repair the pending provider-debit entry from verified
      // evidence. A delivered transaction is posted; unresolved delivery
      // remains pending and is excluded from realized purchase profit.
      await client.query(`
        INSERT INTO business_ledger_entries (
          id, entry_type, category, direction, amount, currency,
          source_type, source_id, reference, description, status,
          cash_account_id, metadata, created_at, updated_at
        )
        SELECT
          'provider-cost-' || t.id,
          'provider_cost',
          'datamart_provider_cost',
          'debit',
          p.actual_provider_cost,
          'GHS',
          'quick_purchase',
          t.id,
          t.reference,
          'DataMart provider debit for Quick Purchase; delivery recognition follows provider confirmation.',
          CASE
            WHEN t.status = 'success'
              AND (p.status IN ('delivered','done') OR p.delivery_status = 'delivered')
            THEN 'posted'
            ELSE 'pending'
          END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', p.provider_cost,
            'actualProviderCost', p.actual_provider_cost,
            'reportedProviderPrice', p.provider_reported_price,
            'evidenceSource', p.actual_provider_cost_source,
            'paymentStatus', p.payment_status,
            'deliveryStatus', p.delivery_status
          ),
          NOW(),
          NOW()
        FROM pending_payments p
        JOIN transactions t ON t.reference = p.reference
        WHERE p.actual_provider_cost_status = 'confirmed'
          AND p.actual_provider_cost > 0
          AND (
            COALESCE(t.title, '') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle, '') ILIKE 'Quick Purchase:%'
          )
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed'
              THEN 'reversed'
            ELSE EXCLUDED.status
          END,
          updated_at = NOW();
      `);

      // Historical Quick Purchase rows were sometimes marked successful
      // when payment was confirmed, even though DataMart delivery remained
      // unknown. Reclassify only those unconfirmed deliveries; do not refund
      // customer wallets or alter the verified Paystack payment status.
      await client.query(`
        UPDATE transactions t
        SET status = CASE
          WHEN EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND (
                p.status = 'delivery_failed'
                OR p.delivery_status IN ('failed','delivery_failed','cancelled')
              )
          ) THEN 'delivery_failed'
          ELSE 'pending'
        END
        WHERE LOWER(COALESCE(t.status,'')) = 'success'
          AND (
            COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pending_payments p
            WHERE p.reference = t.reference
              AND p.payment_status = 'paid'
              AND (
                p.status IN ('delivered','done')
                OR p.delivery_status = 'delivered'
              )
          );
      `);

      // ==============================================
      // AMG SERVICE PRICES
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS service_prices (
          id TEXT PRIMARY KEY,
          service TEXT NOT NULL,
          bundle_name TEXT NOT NULL,
          agent_price NUMERIC DEFAULT 0,
          quick_price NUMERIC DEFAULT 0,
          updated_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(service, bundle_name)
        );
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_price NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS network TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS capacity NUMERIC;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS checker_type TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_product_key TEXT;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
      `);

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_available BOOLEAN NOT NULL DEFAULT true;
      `);

      // ==============================================
      // ADMIN PROMOTION
      // ==============================================

      const adminEmail = process.env.ADMIN_EMAIL?.trim();

      if (adminEmail) {
        const result = await client.query(
          `UPDATE users
           SET role = 'admin'
           WHERE LOWER(TRIM(email)) = LOWER($1)
           RETURNING id, email, role;`,
          [adminEmail]
        );

        console.log(
          'ADMIN PROMOTION RESULT:',
          result.rows.length,
          result.rows.map(user => ({
            email: user.email,
            role: user.role
          }))
        );
      } else {
        console.log(
          'ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing'
        );
      }

      // ==============================================
      // INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_user
        ON transactions(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_status
        ON transactions(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_reference
        ON transactions(reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_withdrawals
        ON transactions(type, status)
        WHERE type IN ('withdraw', 'withdrawal');
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payout_reference
        ON transactions(payout_reference);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_user
        ON pending_payments(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_status
        ON pending_payments(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_delivery_status
        ON pending_payments(delivery_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_payment_status
        ON pending_payments(payment_status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_service
        ON service_prices(service);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_network
        ON service_prices(network);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_active
        ON service_prices(is_active);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_data_lookup
        ON service_prices(service, network, capacity);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_service_prices_checker_lookup
        ON service_prices(service, checker_type);
      `);

      // ==============================================
      // WITHDRAWAL REVENUE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_status
        ON withdrawal_revenue(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_user
        ON withdrawal_revenue(user_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_created
        ON withdrawal_revenue(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_withdrawal_revenue_payout
        ON withdrawal_revenue(payout_reference);
      `);

      // ==============================================
      // BUSINESS FINANCE INDEXES
      // ==============================================

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_type
        ON business_ledger_entries(entry_type);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_category
        ON business_ledger_entries(category);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_status
        ON business_ledger_entries(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_created
        ON business_ledger_entries(created_at);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_ledger_account
        ON business_ledger_entries(cash_account_id);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_status
        ON business_expenses(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_expenses_date
        ON business_expenses(expense_date);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_status
        ON business_cash_movements(status);
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_business_cash_movements_created
        ON business_cash_movements(created_at);
      `);

      // ==============================================
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger, AMG business finance tables and migrations ready'
      );

    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});

      console.error(
        '❌ Database initialization error:',
        error.message
      );

      throw error;

    } finally {
      client.release();
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    initialized = false;
    throw error;
  }
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

export { pool };

export default pool;
