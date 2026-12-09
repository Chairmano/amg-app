// backend/lib/db.js
// ONLY job: connect to Postgres + create tables
import pg from 'pg';

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL
    ? { rejectUnauthorized: false }
    : false,
});

let initialized = false;

// ADDED - admin.js + other routes import { query }
export async function query(text, params){
  return pool.query(text, params);
}

export async function initDB() {
  if (initialized) return;
  initialized = true;

  await pool.query(`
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

  await pool.query(`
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

  await pool.query(`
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

  // FIXED - these 3 are now INSIDE initDB, before the log
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'user';`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked BOOLEAN DEFAULT false;`);
  await pool.query(`UPDATE users SET role = 'admin' WHERE email = 'gratefulmansoor@gmail.com';`);

  // === ADMIN V2 - Agents + Prices ===
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_tier TEXT DEFAULT 'bronze';`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS total_sales NUMERIC DEFAULT 0;`);

  await pool.query(`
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

  // Seed default prices if empty
  await pool.query(`
    INSERT INTO service_prices (id, service, bundle_name, agent_price, quick_price) VALUES
    ('mtn-1gb','data','MTN 1GB', 4.50, 5.00),
    ('mtn-5gb','data','MTN 5GB', 20.00, 22.50),
    ('telecel-1gb','data','Telecel 1GB', 4.50, 5.00),
    ('airtime-10','airtime','Airtime GH₵10', 10.00, 10.00)
    ON CONFLICT (service, bundle_name) DO NOTHING;
  `);

  console.log('✅ DB tables ready');
}

export default pool;