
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
        ADD COLUMN IF NOT EXISTS actual_provider_balance_before NUMERIC(14,2);
      `);
      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS actual_provider_balance_after NUMERIC(14,2);
      `);
      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS actual_provider_cost_confirmed_at TIMESTAMPTZ;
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
        ADD COLUMN IF NOT EXISTS actual_provider_balance_before NUMERIC(14,2);
      `);
      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS actual_provider_balance_after NUMERIC(14,2);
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
      // Configured provider_cost remains a catalogue price, not the actual provider debit.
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
        ADD COLUMN IF NOT EXISTS actual_provider_balance_before NUMERIC(14,2);
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS actual_provider_balance_after NUMERIC(14,2);
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS actual_provider_cost_confirmed_at TIMESTAMPTZ;
      `);
      // Configured provider_cost remains a catalogue price, not the actual provider debit.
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
        ADD COLUMN IF NOT EXISTS actual_provider_balance_before NUMERIC(14,2);
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS actual_provider_balance_after NUMERIC(14,2);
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
      // Provider charge evidence: require a matching provider balance delta.
      await client.query(`
        WITH raw AS (
          SELECT p.reference,
            COALESCE(p.provider_response->'data'->>'balanceBefore', p.bundle->'provider'->'data'->>'balanceBefore') AS before_text,
            COALESCE(p.provider_response->'data'->>'balanceAfter', p.bundle->'provider'->'data'->>'balanceAfter') AS after_text,
            COALESCE(p.provider_response->'data'->>'price', p.bundle->'provider'->'data'->>'price') AS price_text
          FROM pending_payments p
          WHERE p.actual_provider_cost_status = 'unknown'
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
          FROM raw
        ),
        evidence AS (
          SELECT *,
            ROUND(balance_before - balance_after, 2) AS balance_delta,
            ROUND(reported_price, 2) AS price_rounded
          FROM parsed
        )
        UPDATE pending_payments p
        SET actual_provider_cost = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
                AND e.balance_delta >= 0
                AND (e.price_rounded IS NULL OR ABS(e.balance_delta - e.price_rounded) <= 0.01)
              THEN e.balance_delta ELSE NULL END,
            provider_reported_price = e.price_rounded,
            actual_provider_cost_status = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
                AND (e.balance_delta < 0 OR (e.price_rounded IS NOT NULL AND ABS(e.balance_delta - e.price_rounded) > 0.01))
              THEN 'mismatch'
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL THEN 'confirmed'
              WHEN e.price_rounded IS NOT NULL THEN 'reported_only'
              ELSE 'unknown'
            END,
            actual_provider_cost_source = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL THEN 'datamart_balance_delta'
              WHEN e.price_rounded IS NOT NULL THEN 'provider_reported_price'
              ELSE NULL
            END,
            actual_provider_balance_before = e.balance_before,
            actual_provider_balance_after = e.balance_after,
            actual_provider_cost_confirmed_at = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
                AND e.balance_delta >= 0
                AND (e.price_rounded IS NULL OR ABS(e.balance_delta - e.price_rounded) <= 0.01)
              THEN COALESCE(p.actual_provider_cost_confirmed_at, NOW())
              ELSE p.actual_provider_cost_confirmed_at
            END,
            updated_at = NOW()
        FROM evidence e
        WHERE p.reference = e.reference;
      `);

      await client.query(`
        UPDATE pending_payments p
        SET provider_reported_price = CASE
              WHEN COALESCE(p.provider_response->'data'->>'price', p.bundle->'provider'->'data'->>'price') ~ '^-?[0-9]+([.][0-9]+)?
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

              THEN COALESCE(p.provider_response->'data'->>'price', p.bundle->'provider'->'data'->>'price')::numeric
              ELSE p.provider_reported_price
            END,
            actual_provider_cost_status = CASE
              WHEN p.actual_provider_cost_status = 'unknown'
                AND COALESCE(p.provider_response->'data'->>'price', p.bundle->'provider'->'data'->>'price') ~ '^-?[0-9]+([.][0-9]+)?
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
            END
        WHERE p.actual_provider_cost_status = 'unknown';
      `);

      // Mirror Quick Purchase references and provider charge evidence to transactions.
      await client.query(`
        UPDATE transactions t
        SET provider_reference = COALESCE(NULLIF(p.provider_reference, p.reference), t.provider_reference),
            provider_response = COALESCE(t.provider_response, p.provider_response),
            actual_provider_cost = COALESCE(p.actual_provider_cost, t.actual_provider_cost),
            provider_reported_price = COALESCE(p.provider_reported_price, t.provider_reported_price),
            actual_provider_cost_status = CASE
              WHEN p.actual_provider_cost_status <> 'unknown' THEN p.actual_provider_cost_status
              ELSE t.actual_provider_cost_status
            END,
            actual_provider_cost_source = COALESCE(p.actual_provider_cost_source, t.actual_provider_cost_source),
            actual_provider_balance_before = COALESCE(p.actual_provider_balance_before, t.actual_provider_balance_before),
            actual_provider_balance_after = COALESCE(p.actual_provider_balance_after, t.actual_provider_balance_after),
            actual_provider_cost_confirmed_at = COALESCE(p.actual_provider_cost_confirmed_at, t.actual_provider_cost_confirmed_at)
        FROM pending_payments p
        WHERE p.reference = t.reference
          AND (
            p.actual_provider_cost_status <> 'unknown'
            OR p.provider_reference IS NOT NULL
            OR p.provider_response IS NOT NULL
          );
      `);

      // Wallet purchases keep their DataMart response on transactions directly.
      await client.query(`
        WITH raw AS (
          SELECT t.id,
            t.provider_response->'data'->>'balanceBefore' AS before_text,
            t.provider_response->'data'->>'balanceAfter' AS after_text,
            t.provider_response->'data'->>'price' AS price_text
          FROM transactions t
          WHERE t.reference LIKE 'AMG-BUY-%'
            AND t.actual_provider_cost_status = 'unknown'
        ),
        parsed AS (
          SELECT id,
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
          FROM raw
        ),
        evidence AS (
          SELECT *,
            ROUND(balance_before - balance_after, 2) AS balance_delta,
            ROUND(reported_price, 2) AS price_rounded
          FROM parsed
        )
        UPDATE transactions t
        SET actual_provider_cost = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
                AND e.balance_delta >= 0
                AND (e.price_rounded IS NULL OR ABS(e.balance_delta - e.price_rounded) <= 0.01)
              THEN e.balance_delta ELSE NULL END,
            provider_reported_price = e.price_rounded,
            actual_provider_cost_status = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
                AND (e.balance_delta < 0 OR (e.price_rounded IS NOT NULL AND ABS(e.balance_delta - e.price_rounded) > 0.01))
              THEN 'mismatch'
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL THEN 'confirmed'
              WHEN e.price_rounded IS NOT NULL THEN 'reported_only'
              ELSE 'unknown'
            END,
            actual_provider_cost_source = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL THEN 'datamart_balance_delta'
              WHEN e.price_rounded IS NOT NULL THEN 'provider_reported_price'
              ELSE NULL
            END,
            actual_provider_balance_before = e.balance_before,
            actual_provider_balance_after = e.balance_after,
            actual_provider_cost_confirmed_at = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
                AND e.balance_delta >= 0
                AND (e.price_rounded IS NULL OR ABS(e.balance_delta - e.price_rounded) <= 0.01)
              THEN COALESCE(t.actual_provider_cost_confirmed_at, NOW())
              ELSE t.actual_provider_cost_confirmed_at
            END
        FROM evidence e
        WHERE t.id = e.id;
      `);

      await client.query(`
        UPDATE transactions t
        SET provider_reported_price = CASE
              WHEN t.provider_response->'data'->>'price' ~ '^-?[0-9]+([.][0-9]+)?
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
              ELSE t.provider_reported_price
            END,
            actual_provider_cost_status = CASE
              WHEN t.actual_provider_cost_status = 'unknown'
                AND t.provider_response->'data'->>'price' ~ '^-?[0-9]+([.][0-9]+)?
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

      // A configured catalogue cost cannot remain posted as if it were actual spend.
      await client.query(`
        UPDATE business_ledger_entries e
        SET status = 'pending',
            description = 'Unverified historical DataMart cost; awaiting actual provider debit evidence.',
            metadata = COALESCE(e.metadata, '{}'::jsonb) || jsonb_build_object(
              'reclassification', 'configured_provider_cost_unverified',
              'reclassifiedAt', NOW()
            ),
            updated_at = NOW()
        FROM transactions t
        LEFT JOIN pending_payments p ON p.reference = t.reference
        WHERE e.source_type = CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
          AND e.source_id = t.id
          AND e.entry_type = 'provider_cost'
          AND e.category = 'datamart_provider_cost'
          AND e.status = 'posted'
          AND COALESCE(NULLIF(t.actual_provider_cost_status,'unknown'), p.actual_provider_cost_status, 'unknown') <> 'confirmed'
          AND ABS(e.amount - COALESCE(t.provider_cost, p.provider_cost, 0)) <= 0.01
          AND t.amount < 0
          AND (t.reference LIKE 'AMG-BUY-%'
            OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%');
      `);

      // Clear stored estimated margin for unresolved or cost-unverified purchases.
      await client.query(`
        UPDATE transactions t
        SET profit = CASE
          WHEN t.status = 'success'
            AND COALESCE(NULLIF(t.actual_provider_cost_status,'unknown'), p.actual_provider_cost_status) = 'confirmed'
            AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) IS NOT NULL
          THEN ROUND(ABS(t.amount) - COALESCE(t.actual_provider_cost, p.actual_provider_cost), 2)
          ELSE NULL
        END
        FROM pending_payments p
        WHERE p.reference = t.reference
          AND t.amount < 0
          AND (t.reference LIKE 'AMG-BUY-%'
            OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%');
      `);
      await client.query(`
        UPDATE transactions t
        SET profit = CASE
          WHEN t.status = 'success'
            AND t.actual_provider_cost_status = 'confirmed'
            AND t.actual_provider_cost IS NOT NULL
          THEN ROUND(ABS(t.amount) - t.actual_provider_cost, 2)
          ELSE NULL
        END
        WHERE t.reference LIKE 'AMG-BUY-%' AND t.amount < 0;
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

      // Reconcile actual provider debits into the central ledger; pending until delivered.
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
          CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END,
          t.id,
          t.reference,
          'DataMart actual debit; posting status follows delivery confirmation.',
          CASE WHEN t.status = 'success'
            AND (t.reference LIKE 'AMG-BUY-%' OR p.delivery_status = 'delivered' OR p.status IN ('delivered','done'))
            THEN 'posted' ELSE 'pending' END,
          NULL,
          jsonb_build_object(
            'configuredProviderCost', t.provider_cost,
            'actualProviderCost', t.actual_provider_cost,
            'reportedProviderPrice', COALESCE(t.provider_reported_price, p.provider_reported_price),
            'balanceBefore', COALESCE(t.actual_provider_balance_before, p.actual_provider_balance_before),
            'balanceAfter', COALESCE(t.actual_provider_balance_after, p.actual_provider_balance_after),
            'evidenceSource', COALESCE(t.actual_provider_cost_source, p.actual_provider_cost_source),
            'transactionStatus', t.status,
            'deliveryStatus', p.delivery_status
          ),
          NOW(), NOW()
        FROM transactions t
        LEFT JOIN pending_payments p ON p.reference = t.reference
        WHERE COALESCE(NULLIF(t.actual_provider_cost_status,'unknown'), p.actual_provider_cost_status) = 'confirmed'
          AND COALESCE(t.actual_provider_cost, p.actual_provider_cost) > 0
          AND t.status <> 'refunded'
          AND t.amount < 0
          AND (t.reference LIKE 'AMG-BUY-%'
            OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
        ON CONFLICT (source_type, source_id, entry_type, category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET
          amount = EXCLUDED.amount,
          metadata = EXCLUDED.metadata,
          status = CASE
            WHEN business_ledger_entries.status = 'reversed' THEN 'reversed'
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
