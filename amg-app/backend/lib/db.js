=// backend/lib/db.js
// ONLY job: connect to PostgreSQL + create tables + transactions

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

// Simple query
export async function query(text, params = []) {
  return pool.query(text, params);
}

// --- Transaction helper ---
// Use this for ALL money operations:
// wallet credit, withdraw, buy, paystack verify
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

      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'user';`);
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked BOOLEAN DEFAULT false;`);
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_tier TEXT DEFAULT 'bronze';`);
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS total_sales NUMERIC DEFAULT 0;`);

      // Admin from env, NOT hardcoded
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
  console.log('ADMIN PROMOTION SKIPPED: ADMIN_EMAIL is missing');
}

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
        INSERT INTO service_prices
          (id, service, bundle_name, agent_price, quick_price)
        VALUES
          ('mtn-1gb', 'data', 'MTN 1GB', 4.50, 5.00),
          ('mtn-5gb', 'data', 'MTN 5GB', 20.00, 22.50),
          ('telecel-1gb', 'data', 'Telecel 1GB', 4.50, 5.00),
          ('airtime-10', 'airtime', 'Airtime GH₵10', 10.00, 10.00)
        ON CONFLICT (service, bundle_name) DO NOTHING;
      `);

      // Indexes - for speed as data grows
      await client.query(`CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_pending_user ON pending_payments(user_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_pending_status ON pending_payments(status);`);

      await client.query('COMMIT');
      initialized = true;
      console.log('✅ DB tables ready');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('❌ Database initialization error:', error.message);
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

export { pool };
export default pool;
