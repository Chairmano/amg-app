// backend/routes/wallet.js
import express from 'express';
import { getWallet, updateWallet, addTransaction, getTransactions } from '../lib/db.js';
import { authMiddleware } from '../lib/auth.js';
const router = express.Router();
router.get('/me', authMiddleware, (req, res) => {
  const w = getWallet(req.user.id);
  const txs = getTransactions(req.user.id);
  res.json({ ...w, thisMonth: 0, transactions: txs.slice(0, 4) });
});
router.post('/withdraw', authMiddleware, (req, res) => {
  const { amount, phone } = req.body;
  if (!amount || amount < 1) return res.status(400).json({ error: 'Invalid amount' });
  if (!phone || phone.length < 9) return res.status(400).json({ error: 'Invalid MoMo number' });
  const w = getWallet(req.user.id);
  if (amount > w.balance) return res.status(400).json({ error: 'Insufficient balance' });
  updateWallet(req.user.id, { balance: w.balance - amount });
  addTransaction({ id: 'WDL-' + Date.now(), userId: req.user.id, title: 'Withdrawal', subtitle: phone, reference: 'AMG-WDL-' + Date.now(), amount: -amount, status: 'pending', date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString(), createdAt: Date.now() });
  res.json({ success: true, message: `GH₵ ${amount} withdrawal to ${phone} is being processed. Admin will approve.` });
});
export default router;// backend/routes/wallet.js
import express from 'express';
import { getWallet, updateWallet, addTransaction, getTransactions } from '../lib/db.js';
import { authMiddleware } from '../lib/auth.js';
const router = express.Router();
router.get('/me', authMiddleware, (req, res) => {
  const w = getWallet(req.user.id);
  const txs = getTransactions(req.user.id);
  res.json({ ...w, thisMonth: 0, transactions: txs.slice(0, 4) });
});
router.post('/withdraw', authMiddleware, (req, res) => {
  const { amount, phone } = req.body;
  if (!amount || amount < 1) return res.status(400).json({ error: 'Invalid amount' });
  if (!phone || phone.length < 9) return res.status(400).json({ error: 'Invalid MoMo number' });
  const w = getWallet(req.user.id);
  if (amount > w.balance) return res.status(400).json({ error: 'Insufficient balance' });
  updateWallet(req.user.id, { balance: w.balance - amount });
  addTransaction({ id: 'WDL-' + Date.now(), userId: req.user.id, title: 'Withdrawal', subtitle: phone, reference: 'AMG-WDL-' + Date.now(), amount: -amount, status: 'pending', date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString(), createdAt: Date.now() });
  res.json({ success: true, message: `GH₵ ${amount} withdrawal to ${phone} is being processed. Admin will approve.` });
});
export default router;