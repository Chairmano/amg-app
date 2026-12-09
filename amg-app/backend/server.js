// backend/server.js - AMG REAL BACKEND - CORRECTED
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
dotenv.config();

import { initDB } from './lib/db.js';
import authRoute from './routes/auth.js';
import walletRoute from './routes/wallet.js';
import paystackRoute from './routes/paystack.js';
import buyRoute from './routes/buy.js';
import transactionsRoute from './routes/transactions.js';
import profileRoute from './routes/profile.js';

// Provider balance - safe import, won't crash if file renamed
let datamartBalance = null;
try {
  const m = await import('./lib/datamart.js');
  datamartBalance = m.datamartBalance || m.providerBalance || m.getBalance || null;
} catch (e) {
  try {
    const m2 = await import('./lib/provider.js');
    datamartBalance = m2.providerBalance || m2.getBalance || m2.datamartBalance || null;
  } catch (e2) {
    console.log('Provider balance module not found, /api/balance disabled');
  }
}

const app = express();
app.use(cors({ origin: true }));
app.use(express.json());

app.get('/', (req, res) => res.json({ ok: true, app: 'AMG Backend - WORKING', time: new Date().toISOString() }));

app.get('/api/balance', async (req, res) => {
  if (!datamartBalance) return res.status(503).json({ error: 'Provider balance not configured' });
  try {
    const r = await datamartBalance();
    res.status(r.status || 200).json(r.data || r);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.use('/api/auth', authRoute);
app.use('/api/wallet', walletRoute);
app.use('/api/paystack', paystackRoute);
app.use('/api/buy', buyRoute);
app.use('/api/transactions', transactionsRoute);
app.use('/api/profile', profileRoute);

// 404 for unknown API routes
app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found: ' + req.path }));

const PORT = process.env.PORT || 5000;

// Init DB, but don't crash server if DB is slow
try {
  await initDB();
  console.log('✅ DB ready');
} catch (e) {
  console.error('DB init failed, server still starting:', e.message);
}

app.listen(PORT, () => console.log(`✅ AMG Backend WORKING on port ${PORT}`));