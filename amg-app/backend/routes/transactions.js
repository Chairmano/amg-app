// backend/routes/transactions.js
// Jobs: list transactions + buy via wallet

import express from 'express';
import crypto from 'crypto';
import { authRequired } from '../lib/auth.js';
import { query, withTransaction } from '../lib/db.js';

const router = express.Router();

function normalizePhone(raw) {
  if (!raw) return '';
  let p = String(raw).trim().replace(/[\s-]/g, '');
  if (p.startsWith('+233')) return p;
  if (p.startsWith('233')) return '+' + p;
  if (p.startsWith('0')) return '+233' + p.slice(1);
  return p;
}

// --------------------------------------------------
// GET HISTORY - with pagination
// GET /api/transactions/me?page=1&limit=20
// --------------------------------------------------
router.get('/me', authRequired, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit || '20', 10) || 20));
    const offset = (page - 1) * limit;

    const [result, summaryResult] = await Promise.all([
      query(
        `SELECT id, user_id, type, title, subtitle, reference, amount, status, created_at
         FROM transactions
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [req.user.id, limit, offset]
      ),
      query(
        `SELECT
           COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS total_in,
           COALESCE(SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END), 0) AS total_out,
           COUNT(*) AS total_count
         FROM transactions WHERE user_id = $1`,
        [req.user.id]
      ),
    ]);

    const transactions = result.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      type: row.type,
      title: row.title || '',
      subtitle: row.subtitle || '',
      reference: row.reference,
      amount: Number(row.amount || 0),
      status: row.status,
      createdAt: row.created_at,
      created_at: row.created_at,
      phone: String(row.subtitle || '').replace(/^To\s+/i, ''),
      service: row.type,
      date: row.created_at
        ? new Date(row.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        : '',
      time: row.created_at
        ? new Date(row.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
        : '',
    }));

    const summaryRow = summaryResult.rows[0];
    const totalCount = Number(summaryRow.total_count || 0);

    return res.json({
      success: true,
      transactions,
      count: transactions.length,
      page,
      limit,
      totalCount,
      totalPages: Math.ceil(totalCount / limit),
      summary: {
        totalIn: Number(summaryRow.total_in || 0),
        totalOut: Number(summaryRow.total_out || 0),
        count: totalCount,
      },
    });
  } catch (e) {
    console.error('Transactions error:', e);
    return res.status(500).json({ success: false, error: 'Failed to load transactions.' });
  }
});

// --------------------------------------------------
// BUY USING WALLET
// --------------------------------------------------
router.post('/buy', authRequired, async (req, res) => {
  const { service, network, amount, phone, bundle, title, bundleName, tab } = req.body || {};

  const numAmount = Number(amount);
  const phoneNumber = normalizePhone(phone);

  if (!Number.isFinite(numAmount) || numAmount <= 0 || Math.round(numAmount * 100) !== numAmount * 100) {
    return res.status(400).json({ success: false, error: 'Enter a valid amount with no more than two decimal places.' });
  }

  if (!/^(?:\+233)\d{9}$/.test(phoneNumber)) {
    return res.status(400).json({ success: false, error: 'Enter a valid Ghana phone number.' });
  }

  const svc = String(service || tab || network || 'data').trim().toLowerCase();
  const name = String(bundleName || title || (typeof bundle === 'string' ? bundle : bundle?.gb || bundle?.title || `${svc} Purchase`));

  // --- PRICE CHECK - NEW ---
  // If bundle exists in service_prices, amount MUST match agent_price
  // If not in table, allow it (for custom airtime amounts) but log it
  let expectedPrice = null;
  try {
    const priceRes = await query(
      `SELECT agent_price FROM service_prices WHERE service = $1 AND bundle_name = $2 LIMIT 1`,
      [svc, name]
    );
    if (priceRes.rows.length) {
      expectedPrice = Number(priceRes.rows[0].agent_price);
      if (Math.abs(expectedPrice - numAmount) > 0.01) {
        return res.status(400).json({
          success: false,
          error: `Price mismatch. ${name} costs GH₵${expectedPrice.toFixed(2)}, not GH₵${numAmount.toFixed(2)}.`,
        });
      }
    }
  } catch (e) {
    console.error('Price check error:', e);
    // Don't block buy if price table fails - but log it
  }

  try {
    const result = await withTransaction(async (client) => {
      const userResult = await client.query(
        `SELECT id, balance, total_spent FROM users WHERE id = $1 FOR UPDATE`,
        [req.user.id]
      );
      if (!userResult.rows.length) {
        throw Object.assign(new Error('User not found.'), { status: 404 });
      }

      const balance = Number(userResult.rows[0].balance || 0);
      if (numAmount > balance) {
        throw Object.assign(new Error('Insufficient balance. Please top up your wallet.'), { status: 400 });
      }

      const updated = await client.query(
        `UPDATE users SET balance = COALESCE(balance, 0) - $1, total_spent = COALESCE(total_spent, 0) + $1 WHERE id = $2 RETURNING balance`,
        [numAmount, req.user.id]
      );

      const reference = `AMG-BUY-${crypto.randomUUID()}`;

      await client.query(
        `INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
        [crypto.randomUUID(), req.user.id, svc, name, `To ${phoneNumber}`, reference, -numAmount, 'pending']
      );

      return { balance: Number(updated.rows[0].balance), reference };
    });

    return res.json({
      success: true,
      message: `${name} recorded - pending delivery.`,
      reference: result.reference,
      balance: result.balance,
      status: 'pending',
    });
  } catch (e) {
    console.error('Buy error:', e);
    if (e.status) return res.status(e.status).json({ success: false, error: e.message });
    return res.status(500).json({ success: false, error: 'Purchase failed. Please try again.' });
  }
});

export default router;