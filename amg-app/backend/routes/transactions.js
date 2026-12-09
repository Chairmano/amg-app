// backend/routes/transactions.js
import express from 'express';
import { getTransactions } from '../lib/db.js';
import { authMiddleware } from '../lib/auth.js';
const router = express.Router();
router.get('/me', authMiddleware, (req, res) => {
  const txs = getTransactions(req.user.id);
  const totalIn = txs.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const totalOut = txs.filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
  res.json({ summary: { totalIn, totalOut, count: txs.length }, transactions: txs });
});
export default router;