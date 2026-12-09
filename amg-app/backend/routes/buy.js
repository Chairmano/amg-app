// backend/routes/buy.js - Buy with WALLET balance (no Paystack)
import express from 'express';
import { authMiddleware } from '../lib/auth.js';
import { getWallet, updateWallet, addTransaction } from '../lib/db.js';
import { datamartPurchase, datamartChecker, datamartMashup } from '../lib/datamart.js';
const router = express.Router();

const PRICES = {
  data: { YELLO: { "1": 5.50, "2": 10.50, "5": 26.00, "10": 49.00 }, TELECEL: { "1": 5.50, "2": 10.50, "5": 26.00, "10": 49.00 }, AT_PREMIUM: { "1": 5.00, "2": 9.50, "5": 24.00, "10": 46.00 } },
  checker: { WAEC: 20, BECE: 20 },
  mashup: { "10": 16, "20": 26, "40": 48, "50": 58, "100": 112 }
};

router.post('/data', authMiddleware, async (req, res) => {
  const { phone, network, capacity } = req.body;
  const price = PRICES.data[network]?.[String(capacity)];
  if (!price) return res.status(400).json({ error: 'Invalid bundle' });
  const w = getWallet(req.user.id);
  if (price > w.balance) return res.status(400).json({ error: 'Insufficient wallet balance. Fund wallet first.' });
  const ref = `AMG-${Date.now()}`;
  const r = await datamartPurchase({ phoneNumber: phone, network, capacity, gateway: 'wallet', ref });
  if (!r.ok) return res.status(400).json({ error: 'Supplier failed: ' + (r.data?.message || 'Try again'), supplier: r.data });
  updateWallet(req.user.id, { balance: w.balance - price, totalSpent: w.totalSpent + price });
  addTransaction({ id: ref, userId: req.user.id, title: 'Data Bundle', subtitle: `${network} • ${capacity}GB`, reference: ref, amount: -price, status: 'success', date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString(), createdAt: Date.now() });
  res.json({ success: true, reference: ref, supplier: r.data });
});

router.post('/checker', authMiddleware, async (req, res) => {
  const { examType } = req.body;
  const price = PRICES.checker[examType] || 20;
  const w = getWallet(req.user.id);
  if (price > w.balance) return res.status(400).json({ error: 'Insufficient balance' });
  const r = await datamartChecker({ examType });
  if (!r.ok) return res.status(400).json({ error: 'Supplier failed', supplier: r.data });
  updateWallet(req.user.id, { balance: w.balance - price, totalSpent: w.totalSpent + price });
  const ref = `AMG-${Date.now()}`;
  addTransaction({ id: ref, userId: req.user.id, title: 'Results Checker', subtitle: examType, reference: ref, amount: -price, status: 'success', date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString(), createdAt: Date.now() });
  res.json({ success: true, reference: ref, serialNumber: r.data?.serialNumber, pin: r.data?.pin, supplier: r.data });
});

router.post('/mashup', authMiddleware, async (req, res) => {
  const { phone, comboCost } = req.body;
  const price = PRICES.mashup[String(comboCost)];
  if (!price) return res.status(400).json({ error: 'Invalid MashUp' });
  const w = getWallet(req.user.id);
  if (price > w.balance) return res.status(400).json({ error: 'Insufficient balance' });
  const r = await datamartMashup({ phoneNumber: phone, comboCost });
  if (!r.ok) return res.status(400).json({ error: 'Supplier failed', supplier: r.data });
  updateWallet(req.user.id, { balance: w.balance - price, totalSpent: w.totalSpent + price });
  const ref = `AMG-${Date.now()}`;
  addTransaction({ id: ref, userId: req.user.id, title: 'MashUp', subtitle: `₵${comboCost} combo`, reference: ref, amount: -price, status: 'success', date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString(), createdAt: Date.now() });
  res.json({ success: true, reference: ref, supplier: r.data });
});

export default router;