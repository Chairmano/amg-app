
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
import passkeyRoutes from './routes/passkeys.js';
import walletRoutes from './routes/wallet.js';
import paystackRoutes from './routes/paystack.js';
import transactionRoutes from './routes/transactions.js';
import adminRoutes from './routes/admin.js';
import profileRoutes from './routes/profile.js';
import notificationRoutes from './routes/notifications.js';
import monazRoutes from './routes/monaz.js';
import complaintRoutes from './routes/complaints.js';
import referralRoutes from './routes/referrals.js';
import { retryDeliveryConfirmationEmails } from './lib/email.js';

const app = express();

// Render terminates TLS and forwards one trusted proxy hop to this service.
// Required so express-rate-limit can safely identify clients from forwarded IPs.
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5000;

// --- CORS ---
const FRONTEND_URLS = (
  process.env.FRONTEND_URLS ||
  process.env.FRONTEND_URL ||
  'https://amg-app-frontend.vercel.app'
)
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      // Allow no-origin requests
      if (!origin) return cb(null, true);

      if (FRONTEND_URLS.includes(origin)) {
        return cb(null, true);
      }

      // Allow Vercel preview deployments
      if (/^https:\/\/amg-app-frontend-.*\.vercel\.app$/.test(origin)) {
        return cb(null, true);
      }

      return cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);

app.use(express.json({
  limit: '100kb',
  verify: (req, res, buffer) => {
    const requestPath = String(req.originalUrl || '').split('?')[0];
    if (requestPath === '/api/paystack/webhook') {
      req.rawBody = Buffer.from(buffer);
    }
  },
}));
app.use(cookieParser());

// --- Rate limits ---
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: {
    success: false,
    message: 'Too many attempts. Try again in 15 minutes.',
  },
  standardHeaders: true,
});

const payLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: {
    success: false,
    message: 'Too many payment attempts. Wait a minute.',
  },
  standardHeaders: true,
  // Provider callbacks must not be blocked by customer-facing payment limits.
  skip: req => String(req.originalUrl || '').split('?')[0] === '/api/paystack/webhook',
});

const buyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: {
    success: false,
    message: 'Too many purchases. Wait a minute.',
  },
  standardHeaders: true,
});

// --- Health check ---
app.get('/health', (req, res) => {
  res.json({
    success: true,
    status: 'ok',
    time: new Date().toISOString(),
  });
});

app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'AMG API is running.',
  });
});

// --- Routes ---
// One mount per router - no duplicates

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/passkeys', authLimiter, passkeyRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/paystack', payLimiter, paystackRoutes);
app.use('/api/transactions', buyLimiter, transactionRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/monaz', rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true }), monazRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/referrals', referralRoutes);

// Admin routes enabled
app.use('/api/admin', adminRoutes);

// --- 404 ---
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.path}`,
  });
});

// --- Global error handler ---
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);

  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({
      success: false,
      message: 'CORS: Origin not allowed.',
    });
  }

  return res.status(500).json({
    success: false,
    message: 'Something went wrong. Try again.',
  });
});

// --- Start ---
async function start() {
  try {
    await initDB();

    app.listen(PORT, () => {
      console.log(`AMG API running on port ${PORT}`);
      console.log(`Frontend(s): ${FRONTEND_URLS.join(', ')}`);
    });

    // Recover failed/stale delivery emails without ever notifying pending orders.
    const emailRetryTimer = setInterval(() => {
      retryDeliveryConfirmationEmails().catch(error => {
        console.error('AMG delivery email retry worker failed:', error.message);
      });
    }, 5 * 60 * 1000);
    emailRetryTimer.unref?.();
    retryDeliveryConfirmationEmails().catch(error => {
      console.error('AMG initial delivery email recovery failed:', error.message);
    });
  } catch (e) {
    console.error(
      'Failed to start server - DB init failed:',
      e.message
    );
    process.exit(1);
  }
}

start();

export default app;
