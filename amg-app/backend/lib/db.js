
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

      // Profile identity and permanent AMG payment reference.
      await client.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS profile_picture_url TEXT;
      `);

      await client.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS payment_code TEXT;
      `);

      await client.query(`
        UPDATE users
        SET payment_code = 'AMG' || UPPER(SUBSTRING(
          MD5(RANDOM()::TEXT || id || CLOCK_TIMESTAMP()::TEXT), 1, 8
        ))
        WHERE payment_code IS NULL OR payment_code = '';
      `);

      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_payment_code_unique
        ON users(payment_code)
        WHERE payment_code IS NOT NULL;
      `);

      // ==============================================
      // WEBAUTHN PASSKEYS
      // ==============================================
      await client.query(`
        CREATE TABLE IF NOT EXISTS user_passkeys (
          credential_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          public_key BYTEA NOT NULL,
          counter BIGINT NOT NULL DEFAULT 0,
          transports JSONB NOT NULL DEFAULT '[]'::jsonb,
          device_type TEXT,
          backed_up BOOLEAN NOT NULL DEFAULT false,
          device_name TEXT NOT NULL DEFAULT 'This device',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_used_at TIMESTAMPTZ
        );
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_user_passkeys_user
        ON user_passkeys(user_id, created_at DESC);
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS webauthn_challenges (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          purpose TEXT NOT NULL CHECK (purpose IN ('registration', 'authentication')),
          challenge TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expiry
        ON webauthn_challenges(expires_at);
      `);
      await client.query(`DELETE FROM webauthn_challenges WHERE expires_at < NOW();`);

      // ==============================================
      // MONAZ CUSTOMER CONVERSATION HISTORY (24-HOUR TTL)
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS monaz_conversations (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          messages JSONB NOT NULL DEFAULT '[]'::jsonb,
          expires_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_monaz_conversations_expiry
        ON monaz_conversations(expires_at);
      `);

      // ==============================================
      // ADMIN BROADCAST NOTIFICATIONS
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS admin_notifications (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_by TEXT REFERENCES users(id),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS user_notification_reads (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          notification_id TEXT NOT NULL REFERENCES admin_notifications(id) ON DELETE CASCADE,
          read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, notification_id)
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_admin_notifications_active_created
        ON admin_notifications(is_active, created_at DESC);
      `);

      // Browser push subscriptions are private to the authenticated account.
      await client.query(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
          endpoint TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
        ON push_subscriptions(user_id);
      `);

      // CUSTOMER COMPLAINTS
      await client.query(`
        CREATE TABLE IF NOT EXISTS customer_complaints (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          reference TEXT,
          category TEXT NOT NULL DEFAULT 'general',
          subject TEXT NOT NULL,
          details TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open'
            CHECK (status IN ('open','in_review','resolved','closed')),
          admin_note TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          resolved_at TIMESTAMPTZ
        );
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_customer_complaints_status_created
        ON customer_complaints(status, created_at DESC);
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_customer_complaints_user_created
        ON customer_complaints(user_id, created_at DESC);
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
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ;`);
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;`);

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
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS actual_provider_cost NUMERIC(14,2);`);
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS provider_reported_price NUMERIC(14,2);`);
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS actual_provider_cost_status TEXT NOT NULL DEFAULT 'unknown';`);
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS actual_provider_cost_source TEXT;`);
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS actual_provider_balance_before NUMERIC(14,2);`);
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS actual_provider_balance_after NUMERIC(14,2);`);
      await client.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS actual_provider_cost_confirmed_at TIMESTAMPTZ;`);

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

      // Seed two evidenced balance snapshots once. These are accounting
      // records, not live balance fetches or money movements. In particular,
      // do not book the owner-reported mixed-project Paystack payout as AMG cash.
      await client.query(`
        INSERT INTO business_cash_accounts (
          id, account_name, account_type, provider, currency,
          opening_balance, active, notes, created_at, updated_at
        )
        VALUES
          (
            'amg-paystack-available',
            'Paystack available balance',
            'processor_balance',
            'Paystack',
            'GHS',
            0.00,
            true,
            'Opening snapshot: GH₵0.00 available balance shown by AMG Finance on 2026-12-26. This is the available balance only. The owner-reported GH₵13.17 pending payout includes AMG and BIGO Data and is deliberately excluded until a settlement statement provides project-level allocation.',
            NOW(),
            NOW()
          ),
          (
            'amg-datamart-provider-wallet',
            'DataMart provider wallet',
            'provider_wallet',
            'DataMart',
            'GHS',
            31.69,
            true,
            'Opening snapshot from DataMart purchase response on 2026-12-26: balanceAfter GH₵31.69. This is a recorded provider-wallet snapshot, not a live balance lookup.',
            NOW(),
            NOW()
          )
        ON CONFLICT (id) DO NOTHING;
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
      await client.query(`ALTER TABLE pending_payments ADD COLUMN IF NOT EXISTS actual_provider_cost NUMERIC(14,2);`);
      await client.query(`ALTER TABLE pending_payments ADD COLUMN IF NOT EXISTS provider_reported_price NUMERIC(14,2);`);
      await client.query(`ALTER TABLE pending_payments ADD COLUMN IF NOT EXISTS actual_provider_cost_status TEXT NOT NULL DEFAULT 'unknown';`);
      await client.query(`ALTER TABLE pending_payments ADD COLUMN IF NOT EXISTS actual_provider_cost_source TEXT;`);
      await client.query(`ALTER TABLE pending_payments ADD COLUMN IF NOT EXISTS actual_provider_balance_before NUMERIC(14,2);`);
      await client.query(`ALTER TABLE pending_payments ADD COLUMN IF NOT EXISTS actual_provider_balance_after NUMERIC(14,2);`);
      await client.query(`ALTER TABLE pending_payments ADD COLUMN IF NOT EXISTS actual_provider_cost_confirmed_at TIMESTAMPTZ;`);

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

      // Track automated Paystack refunds separately from supplier-side order state.
      // Refund creation is idempotent and completion is confirmed by Paystack events.
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_refund_reference TEXT;
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_refund_status TEXT NOT NULL DEFAULT 'not_requested';
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_refund_amount NUMERIC(14,2);
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_refund_response JSONB;
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_refund_error TEXT;
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_refund_updated_at TIMESTAMPTZ;
      `);
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_refunded_at TIMESTAMPTZ;
      `);
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_payments_paystack_refund_reference
        ON pending_payments(paystack_refund_reference)
        WHERE paystack_refund_reference IS NOT NULL;
      `);

      // Customer-facing Paystack fee pass-through. The existing amount column
      // remains the product price or wallet credit; payment_total is the
      // gross amount verified with Paystack.
      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS payment_total NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_fee_estimate NUMERIC(14,2);
      `);

      await client.query(`
        ALTER TABLE pending_payments
        ADD COLUMN IF NOT EXISTS paystack_fee_rate NUMERIC(8,6);
      `);
      // Backfill DataMart charges only where reported price and balance delta agree.
      await client.query(`
        WITH raw AS (
          SELECT reference,
            COALESCE(provider_response->'data'->>'balanceBefore',bundle->'provider'->'data'->>'balanceBefore') AS before_text,
            COALESCE(provider_response->'data'->>'balanceAfter',bundle->'provider'->'data'->>'balanceAfter') AS after_text,
            COALESCE(provider_response->'data'->>'price',bundle->'provider'->'data'->>'price') AS price_text
          FROM pending_payments WHERE actual_provider_cost_status='unknown'
        ),
        parsed AS (
          SELECT reference,
            CASE WHEN before_text ~ '^-?[0-9]+([.][0-9]+)?$' THEN before_text::numeric END AS balance_before,
            CASE WHEN after_text ~ '^-?[0-9]+([.][0-9]+)?$' THEN after_text::numeric END AS balance_after,
            CASE WHEN price_text ~ '^-?[0-9]+([.][0-9]+)?$' THEN price_text::numeric END AS reported_price
          FROM raw
        ),
        evidence AS (
          SELECT *, ROUND(balance_before-balance_after,2) AS debit,
            ROUND(reported_price,2) AS price FROM parsed
        )
        UPDATE pending_payments p
        SET actual_provider_cost = CASE WHEN e.debit>=0
              AND (e.price IS NULL OR ABS(e.debit-e.price)<=0.01) THEN e.debit ELSE NULL END,
            provider_reported_price = e.price,
            actual_provider_cost_status = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
                AND (e.debit<0 OR (e.price IS NOT NULL AND ABS(e.debit-e.price)>0.01)) THEN 'mismatch'
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL THEN 'confirmed'
              WHEN e.price IS NOT NULL THEN 'reported_only' ELSE 'unknown' END,
            actual_provider_cost_source = CASE
              WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL THEN 'datamart_balance_delta'
              WHEN e.price IS NOT NULL THEN 'provider_reported_price' ELSE NULL END,
            actual_provider_balance_before = e.balance_before,
            actual_provider_balance_after = e.balance_after,
            actual_provider_cost_confirmed_at = CASE WHEN e.balance_before IS NOT NULL AND e.balance_after IS NOT NULL
              AND e.debit>=0 AND (e.price IS NULL OR ABS(e.debit-e.price)<=0.01)
              THEN COALESCE(p.actual_provider_cost_confirmed_at,NOW()) ELSE p.actual_provider_cost_confirmed_at END,
            updated_at = NOW()
        FROM evidence e
        WHERE p.reference=e.reference;
      `);

      await client.query(`
        UPDATE transactions t
        SET provider_reference=COALESCE(NULLIF(p.provider_reference,p.reference),t.provider_reference),
            provider_response=COALESCE(t.provider_response,p.provider_response),
            actual_provider_cost=COALESCE(p.actual_provider_cost,t.actual_provider_cost),
            provider_reported_price=COALESCE(p.provider_reported_price,t.provider_reported_price),
            actual_provider_cost_status=CASE WHEN p.actual_provider_cost_status<>'unknown'
              THEN p.actual_provider_cost_status ELSE t.actual_provider_cost_status END,
            actual_provider_cost_source=COALESCE(p.actual_provider_cost_source,t.actual_provider_cost_source),
            actual_provider_balance_before=COALESCE(p.actual_provider_balance_before,t.actual_provider_balance_before),
            actual_provider_balance_after=COALESCE(p.actual_provider_balance_after,t.actual_provider_balance_after),
            actual_provider_cost_confirmed_at=COALESCE(p.actual_provider_cost_confirmed_at,t.actual_provider_cost_confirmed_at)
        FROM pending_payments p WHERE p.reference=t.reference;
      `);

      // Wallet purchases carry their DataMart response directly on transactions.
      await client.query(`
        WITH raw AS (
          SELECT t.id,
            CASE WHEN t.provider_response->'data'->>'balanceBefore' ~ '^-?[0-9]+([.][0-9]+)?$'
              THEN (t.provider_response->'data'->>'balanceBefore')::numeric END AS balance_before,
            CASE WHEN t.provider_response->'data'->>'balanceAfter' ~ '^-?[0-9]+([.][0-9]+)?$'
              THEN (t.provider_response->'data'->>'balanceAfter')::numeric END AS balance_after,
            CASE WHEN t.provider_response->'data'->>'price' ~ '^-?[0-9]+([.][0-9]+)?$'
              THEN (t.provider_response->'data'->>'price')::numeric END AS reported_price
          FROM transactions t
          WHERE t.reference LIKE 'AMG-BUY-%'
            AND t.actual_provider_cost_status='unknown'
        ),
        parsed AS (
          SELECT *, ROUND(balance_before-balance_after,2) AS debit,
            ROUND(reported_price,2) AS price FROM raw
        )
        UPDATE transactions t
        SET actual_provider_cost=CASE WHEN x.balance_before IS NOT NULL AND x.balance_after IS NOT NULL
              AND x.debit>=0 AND (x.price IS NULL OR ABS(x.debit-x.price)<=0.01)
              THEN x.debit ELSE NULL END,
            provider_reported_price=x.price,
            actual_provider_cost_status=CASE
              WHEN x.balance_before IS NOT NULL AND x.balance_after IS NOT NULL
                AND (x.debit<0 OR (x.price IS NOT NULL AND ABS(x.debit-x.price)>0.01)) THEN 'mismatch'
              WHEN x.balance_before IS NOT NULL AND x.balance_after IS NOT NULL THEN 'confirmed'
              WHEN x.price IS NOT NULL THEN 'reported_only' ELSE 'unknown' END,
            actual_provider_cost_source=CASE WHEN x.balance_before IS NOT NULL AND x.balance_after IS NOT NULL
              THEN 'datamart_balance_delta' WHEN x.price IS NOT NULL THEN 'provider_reported_price' ELSE NULL END,
            actual_provider_balance_before=x.balance_before,
            actual_provider_balance_after=x.balance_after,
            actual_provider_cost_confirmed_at=CASE WHEN x.balance_before IS NOT NULL AND x.balance_after IS NOT NULL
              AND x.debit>=0 AND (x.price IS NULL OR ABS(x.debit-x.price)<=0.01)
              THEN COALESCE(t.actual_provider_cost_confirmed_at,NOW()) ELSE t.actual_provider_cost_confirmed_at END
        FROM parsed x WHERE t.id=x.id;
      `);

      await client.query(`
        UPDATE transactions
        SET profit=CASE WHEN status='success' AND actual_provider_cost_status='confirmed'
          AND actual_provider_cost IS NOT NULL THEN ROUND(ABS(amount)-actual_provider_cost,2)
          ELSE NULL END
        WHERE reference LIKE 'AMG-BUY-%' AND amount<0;
      `);

      await client.query(`
        UPDATE business_ledger_entries e
        SET status='pending',
            description='Unverified historical DataMart cost; awaiting actual provider debit evidence.',
            metadata=COALESCE(e.metadata,'{}'::jsonb)||jsonb_build_object('reclassification','configured_provider_cost_unverified'),
            updated_at=NOW()
        FROM transactions t LEFT JOIN pending_payments p ON p.reference=t.reference
        WHERE e.source_id=t.id
          AND e.source_type=CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END
          AND e.entry_type='provider_cost' AND e.category='datamart_provider_cost'
          AND e.status='posted'
          AND COALESCE(NULLIF(t.actual_provider_cost_status,'unknown'),p.actual_provider_cost_status,'unknown')<>'confirmed'
          AND ABS(e.amount-COALESCE(t.provider_cost,p.provider_cost,0))<=0.01;
      `);

      await client.query(`
        UPDATE transactions t
        SET profit=CASE WHEN t.status='success'
          AND COALESCE(NULLIF(t.actual_provider_cost_status,'unknown'),p.actual_provider_cost_status)='confirmed'
          AND COALESCE(t.actual_provider_cost,p.actual_provider_cost) IS NOT NULL
          THEN ROUND(ABS(t.amount)-COALESCE(t.actual_provider_cost,p.actual_provider_cost),2)
          ELSE NULL END
        FROM pending_payments p WHERE p.reference=t.reference AND t.amount<0;
      `);
      await client.query(`
        UPDATE pending_payments
        SET profit=CASE WHEN payment_status='paid'
          AND (status IN ('delivered','done') OR delivery_status='delivered')
          AND actual_provider_cost_status='confirmed' AND actual_provider_cost IS NOT NULL
          THEN ROUND(amount-actual_provider_cost,2) ELSE NULL END
        WHERE LOWER(COALESCE(service,'')) IN ('data','checker');
      `);

      await client.query(`
        INSERT INTO business_ledger_entries (
          id,entry_type,category,direction,amount,currency,source_type,source_id,
          reference,description,status,metadata,created_at,updated_at
        )
        SELECT 'provider-cost-'||t.id,'provider_cost','datamart_provider_cost','debit',
          COALESCE(t.actual_provider_cost,p.actual_provider_cost),'GHS',
          CASE WHEN t.reference LIKE 'AMG-BUY-%' THEN 'wallet_purchase' ELSE 'quick_purchase' END,
          t.id,t.reference,'DataMart actual debit; ledger status follows delivery.',
          CASE WHEN t.status='success' AND
            (t.reference LIKE 'AMG-BUY-%' OR p.delivery_status='delivered' OR p.status IN ('delivered','done'))
            THEN 'posted' ELSE 'pending' END,
          jsonb_build_object('configuredProviderCost',t.provider_cost,
            'actualProviderCost',COALESCE(t.actual_provider_cost,p.actual_provider_cost),
            'reportedProviderPrice',COALESCE(t.provider_reported_price,p.provider_reported_price),
            'balanceBefore',COALESCE(t.actual_provider_balance_before,p.actual_provider_balance_before),
            'balanceAfter',COALESCE(t.actual_provider_balance_after,p.actual_provider_balance_after)),
          NOW(),NOW()
        FROM transactions t LEFT JOIN pending_payments p ON p.reference=t.reference
        WHERE COALESCE(NULLIF(t.actual_provider_cost_status,'unknown'),p.actual_provider_cost_status)='confirmed'
          AND COALESCE(t.actual_provider_cost,p.actual_provider_cost)>0
          AND t.status<>'refunded' AND t.amount<0
          AND (t.reference LIKE 'AMG-BUY-%'
            OR COALESCE(t.title,'') ILIKE 'Quick Purchase -%'
            OR COALESCE(t.subtitle,'') ILIKE 'Quick Purchase:%')
        ON CONFLICT (source_type,source_id,entry_type,category)
          WHERE source_type IS NOT NULL AND source_id IS NOT NULL
        DO UPDATE SET amount=EXCLUDED.amount,metadata=EXCLUDED.metadata,
          status=CASE WHEN business_ledger_entries.status='reversed' THEN 'reversed'
            ELSE EXCLUDED.status END,updated_at=NOW();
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

      await client.query(`
        ALTER TABLE service_prices
        ADD COLUMN IF NOT EXISTS provider_checked_at TIMESTAMPTZ;
      `);

      // ==============================================
      // AGENT-DEFINED RESALE PRICES
      // The agent's own resale price is separate from the
      // AMG-controlled wholesale agent_price on service_prices.
      // ==============================================

      await client.query(`
        CREATE TABLE IF NOT EXISTS agent_resale_prices (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES service_prices(id) ON DELETE CASCADE,
          resale_price NUMERIC(14,2) NOT NULL CHECK (resale_price > 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(agent_id, product_id)
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_agent_resale_prices_agent
        ON agent_resale_prices(agent_id, updated_at DESC);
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
      // IDEMPOTENT CUSTOMER EMAIL OUTBOX
      // ==============================================
      await client.query(`
        CREATE TABLE IF NOT EXISTS customer_email_notifications (
          reference TEXT PRIMARY KEY,
          user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          recipient TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          sent_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_customer_email_notifications_status
        ON customer_email_notifications(status, updated_at);
      `);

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
        CREATE INDEX IF NOT EXISTS idx_pending_quick_purchase_phone_created
        ON pending_payments(phone, created_at DESC)
        WHERE service IN ('data', 'checker') AND payment_status = 'paid';
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_pending_quick_purchase_user_created
        ON pending_payments(user_id, created_at DESC)
        WHERE service IN ('data', 'checker') AND payment_status = 'paid';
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
