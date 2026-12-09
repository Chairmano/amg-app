import pg from 'pg';

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

let initialized = false;

export async function initDB() {
  if (initialized) return;
  initialized = true;
  try {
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
    console.log('✅ DB tables ready');
  } catch (e) {
    console.error('DB init error:', e.message);
  }
}

export function getPool() {
  return pool;
}

export default pool;