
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

      // AMG withdrawal service fee.
      // Existing transactions remain NULL and are treated
      // as legacy withdrawals with no recorded service fee.
      await client.query(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS withdrawal_fee NUMERIC;
      `);

      // Total amount debited from the customer's wallet.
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

      // Track when the payout cost is confirmed.
      await client.query(`
        ALTER TABLE withdrawal_revenue
        ADD COLUMN IF NOT EXISTS paystack_fee_confirmed_at TIMESTAMPTZ;
      `);

      // Optional audit information from Paystack.
      await client.query(`
        ALTER TABLE withdrawal_revenue
        ADD COLUMN IF NOT EXISTS paystack_response JSONB;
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
      // REVENUE LEDGER INDEXES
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
      // COMPLETE
      // ==============================================

      await client.query('COMMIT');

      initialized = true;

      console.log(
        '✅ DB tables, withdrawal revenue ledger and migrations ready'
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
