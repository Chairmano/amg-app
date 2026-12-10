// backend/server.js
// Entry point - mounts all routes

import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';

dotenv.config();

import { initDB } from './lib/db.js';
import authRoutes from './routes/auth.js';
import walletRoutes from './routes/wallet.js';
import paystackRoutes from './routes/paystack.js';
import transactionRoutes from './routes/transactions.js';
// import profileRoutes from './routes/profile.js'; // uncomment when you send profile.js
// import adminRoutes from './routes/admin.js'; // uncomment when you send admin.js

const app = express();
const PORT = process.env.PORT || 5000;

// --- CORS ---
const FRONTEND_URLS = (process.env.FRONTEND_URLS || process.env.FRONTEND_URL || 'https://amg-app-frontend.vercel.app')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      // Allow no-origin (mobile apps, Postman, Render health check)
      if (!origin) return cb(null, true);
      if (FRONTEND_URLS.includes(origin)) return cb(null, true);
      // Allow Vercel preview deployments for this project
      if (/^https:\/\/amg-app-frontend-.*\.vercel\.app$/.test(origin)) return cb(null, true);
      return cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

// --- Rate limits ---
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 30, // 30 login/register attempts per IP
  message: { success: false, message: 'Too many attempts. Try again in 15 minutes.' },
  standardHeaders: true,
});

const payLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 min
  max: 10, // 10 payment inits per IP per min
  message: { success: false, message: 'Too many payment attempts. Wait a minute.' },
  standardHeaders: true,
});

const buyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: { success: false, message: 'Too many purchases. Wait a minute.' },
  standardHeaders: true,
});

// --- Health check - for Render ---
app.get('/health', (req, res) => {
  res.json({ success: true, status: 'ok', time: new Date().toISOString() });
});

app.get('/', (req, res) => {
  res.json({ success: true, message: 'AMG API is running.' });
});

// --- Routes ---
// ONE mount per router - no duplicates
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/paystack', payLimiter, paystackRoutes);
app.use('/api/transactions', buyLimiter, transactionRoutes);
// app.use('/api/profile', profileRoutes);
// app.use('/api/admin', adminRoutes);

// --- 404 ---
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.path}` });
});

// --- Global error handler - always JSON, never HTML crash ---
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ success: false, message: 'CORS: Origin not allowed.' });
  }
  return res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
});

// --- Start ---
async function start() {
  try {
    await initDB();
    app.listen(PORT, () => {
      console.log(`✅ AMG API running on port ${PORT}`);
      console.log(`✅ Frontend(s): ${FRONTEND_URLS.join(', ')}`);
    });
  } catch (e) {
    console.error('❌ Failed to start server - DB init failed:', e.message);
    process.exit(1); // Crash loudly, don't run without DB
  }
}

start();

export default app;