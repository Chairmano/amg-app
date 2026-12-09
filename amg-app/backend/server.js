// backend/server.js
// ONLY job: start server + connect routes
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
import adminRoute from './routes/admin.js'; // ← ADDED

const app = express();

app.use(cors({ origin: true }));
app.use(express.json());

// Health check
app.get('/', (req, res) => {
  res.json({
    ok: true,
    app: 'AMG Backend - WORKING',
    time: new Date().toISOString(),
  });
});

// Routes
app.use('/api/auth', authRoute);
app.use('/api/wallet', walletRoute);
app.use('/api/paystack', paystackRoute);
app.use('/api/buy', buyRoute);
app.use('/api/transactions', transactionsRoute);
app.use('/api/profile', profileRoute);
app.use('/api/admin', adminRoute); // ← ADDED - MUST be before the 404 below

// Unknown API route
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API route not found: ' + req.path });
});

const PORT = process.env.PORT || 5000;

try {
  await initDB();
  console.log('✅ DB ready');
} catch (e) {
  console.error('DB init failed:', e.message);
}

app.listen(PORT, () => {
  console.log(`✅ AMG Backend WORKING on port ${PORT}`);
});