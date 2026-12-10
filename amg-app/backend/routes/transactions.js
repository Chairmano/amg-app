// backend/routes/transactions.js - FIXED
// Jobs: list transactions + buy via wallet (dashboard calls this)
import express from 'express';
import { authRequired } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

// GET /api/transactions/me - Returns newest first, now with summary + phone
router.get('/me', authRequired, async (req, res) => {
  await initDB();
  try {
    const result = await query(
      `SELECT id, user_id, type, title, subtitle, reference, amount, status, created_at
       FROM transactions
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.id]
    );

    const transactions = result.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      type: row.type,
      title: row.title,
      subtitle: row.subtitle,
      reference: row.reference,
      amount: Number(row.amount || 0),
      status: row.status,
      createdAt: row.created_at,
      created_at: row.created_at,
      // Dashboard expects phone + service - frontend was getting blank before
      phone: (row.subtitle || '').replace(/^To\s+/i, ''),
      service: row.type,
      date: row.created_at ? new Date(row.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '',
      time: row.created_at ? new Date(row.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '',
    }));

    // Summary - fixes transactions.html showing fake GH₵ 1,850 / 48
    let totalIn = 0, totalOut = 0;
    transactions.forEach(t => { if (t.amount > 0) totalIn += t.amount; else totalOut += Math.abs(t.amount); });

    res.json({
      success: true,
      transactions,
      count: transactions.length,
      summary: { totalIn, totalOut, count: transactions.length },
    });
  } catch (e) {
    console.error('Transactions error:', e.message);
    res.status(500).json({ error: 'Failed to load transactions' });
  }
});

// POST /api/transactions/buy - FIXES dashboard 404
// Dashboard calls /api/transactions/buy, backend only had /api/buy
// Accepts dashboard field names: title, bundle, network, tab
router.post('/buy', authRequired, async (req, res) => {
  await initDB();
  const { service, network, amount, phone, bundle, title, bundleName, tab } = req.body;
  const svc = service || network || 'data';
  const numAmount = Number(amount);
  const name = bundleName || title || (typeof bundle === 'string' ? bundle : bundle?.gb || bundle?.title || `${svc} Purchase`);

  if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Enter a valid amount' });
  if (!phone || String(phone).length < 9) return res.status(400).json({ error: 'Enter a valid phone number' });

  try {
    const userRes = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!userRes.rows.length) return res.status(404).json({ error: 'User not found' });
    const user = userRes.rows[0];
    if (numAmount > Number(user.balance)) return res.status(400).json({ error: 'Insufficient balance. Please top up your wallet.' });

    // NOTE: no provider wired yet - record as PENDING, do NOT claim delivered
    // This stops "successful but no data" fake success
    const newBalance = Number(user.balance) - numAmount;
    const newSpent = Number(user.total_spent || 0) + numAmount;
    await query('UPDATE users SET balance = $1, total_spent = $2 WHERE id = $3', [newBalance, newSpent, user.id]);

    const reference = `AMG-BUY-${String(Date.now()).slice(-6)}`;
    await query(
      `INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [`txn-${Date.now()}`, user.id, svc, name, `To ${phone}`, reference, -numAmount, 'pending']
    );

    res.json({ success: true, message: `${name} recorded - pending delivery`, reference, balance: newBalance });
  } catch (e) {
    console.error('Buy error:', e.message);
    res.status(500).json({ error: 'Purchase failed. Try again.' });
  }
});

export default router;