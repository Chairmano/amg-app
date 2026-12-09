// backend/routes/transactions.js
// ONLY job: list transactions for the logged-in user
import express from 'express';
import { authRequired } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

// GET /api/transactions/me
// Returns newest first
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
      // For frontend that expects date / time separately
      date: row.created_at ? new Date(row.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '',
      time: row.created_at ? new Date(row.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '',
    }));

    res.json({
      success: true,
      transactions,
      count: transactions.length,
    });
  } catch (e) {
    console.error('Transactions error:', e.message);
    res.status(500).json({ error: 'Failed to load transactions' });
  }
});

export default router;