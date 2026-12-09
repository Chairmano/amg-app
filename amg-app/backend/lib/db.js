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

  console.log('✅ DB tables ready');
}

export default pool;