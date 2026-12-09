// backend/server.js - AMG REAL BACKEND
import { initDB } from './lib/db.js';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
dotenv.config();

import authRoute from './routes/auth.js';
import walletRoute from './routes/wallet.js';
import paystackRoute from './routes/paystack.js';
import buyRoute from './routes/buy.js';
import transactionsRoute from './routes/transactions.js';
import profileRoute from './routes/profile.js';
import { datamartBalance } from './lib/datamart.js';

const app = express();
app.use(cors({ origin: true }));
app.use(express.json());

app.get('/', (req, res) => res.json({ ok: true, app: 'AMG Backend - WORKING', time: new Date().toISOString() }));
app.get('/api/balance', async (req, res) => {
  try { const r = await datamartBalance(); res.status(r.status).json(r.data); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.use('/api/auth', authRoute);
app.use('/api/wallet', walletRoute);
app.use('/api/paystack', paystackRoute);
app.use('/api/buy', buyRoute);
app.use('/api/transactions', transactionsRoute);
app.use('/api/profile', profileRoute);

const PORT = process.env.PORT || 5000; 
await initDB();

app.listen(PORT, () => console.log(`✅ AMG Backend WORKING on http://localhost:${PORT}`));