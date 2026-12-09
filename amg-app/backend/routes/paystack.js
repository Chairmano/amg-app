// backend/routes/paystack.js - REAL: init + verify + deliver
import express from 'express';
import { paystackInit, paystackVerify } from '../lib/paystack.js';
import { savePendingPayment, findPendingByRef, markPendingDone, getWallet, updateWallet, addTransaction } from '../lib/db.js';
import { datamartPurchase, datamartChecker, datamartMashup } from '../lib/datamart.js';
const router = express.Router();

/* AMG SELLING PRICES - must match frontend/quick-purchase.js */
const PRICES = {
  data: { YELLO: { "1": 5.50, "2": 10.50, "5": 26.00, "10": 49.00 }, TELECEL: { "1": 5.50, "2": 10.50, "5": 26.00, "10": 49.00 }, AT_PREMIUM: { "1": 5.00, "2": 9.50, "5": 24.00, "10": 46.00 } },
  checker: { WAEC: 20, BECE: 20 },
  mashup: { "10": 16, "20": 26, "40": 48, "50": 58, "100": 112 },
  airtime: { "5": 5.25, "10": 10.50, "20": 21, "50": 52.50, "100": 105 }
};

router.post('/initialize', async (req, res) => {
  const { phone, bundle, service, network, amount, purpose, method } = req.body;
  // Wallet top-up
  if (purpose === 'wallet-topup') {
    if (!amount || amount < 1) return res.status(400).json({ error: 'Enter valid amount' });
    const ref = `${process.env.REF_PREFIX || 'AMG-'}WALLET-${Date.now()}`;
    savePendingPayment({ reference: ref, type: 'wallet-topup', amount: Number(amount), phone, status: 'pending', createdAt: Date.now(), userId: req.user?.id || null });
    const r = await paystackInit({ email: req.body.email || 'customer@amg.com', amountGHS: amount, reference: ref, callback_url: `${process.env.FRONTEND_URL}/verify.html?ref=${ref}`, metadata: { purpose, phone } });
    if (!r.ok) return res.status(400).json({ error: r.data?.message || 'Paystack failed to start' });
    return res.json({ authorization_url: r.data.data.authorization_url, reference: ref });
  }
  
  // Purchase: verify price on BACKEND - never trust frontend price
  let expected = 0;
  if (service === 'checker') expected = PRICES.checker[bundle.type || 'WAEC'];
  else if (service === 'mashup') expected = PRICES.mashup[String(bundle.comboCost)];
  else if (service === 'airtime') expected = PRICES.airtime[String(bundle.airtimeAmount)];
  else expected = PRICES.data[network]?.[String(bundle.capacity)];
  if (!expected) return res.status(400).json({ error: 'Invalid bundle selected' });
  if (!phone || phone.length !== 10) return res.status(400).json({ error: 'Enter valid 10-digit number' });
  
  const ref = `${process.env.REF_PREFIX || 'AMG-'}${Date.now()}`;
  savePendingPayment({ reference: ref, type: 'purchase', amount: expected, phone, service, network, bundle, status: 'pending', createdAt: Date.now() });
  const r = await paystackInit({ email: req.body.email || 'customer@amg.com', amountGHS: expected, reference: ref, callback_url: `${process.env.FRONTEND_URL}/verify.html?ref=${ref}`, metadata: { service, phone } });
  if (!r.ok) return res.status(400).json({ error: r.data?.message || 'Paystack failed' });
  res.json({ authorization_url: r.data.data.authorization_url, reference: ref, amount: expected });
});

/* Paystack calls this after payment - FRONTEND also calls it on verify.html */
router.get('/verify/:reference', async (req, res) => {
  const { reference } = req.params;
  const pending = findPendingByRef(reference);
  if (!pending) return res.status(404).json({ error: 'Payment not found' });
  if (pending.status === 'done') return res.json({ success: true, alreadyDone: true, pending });
  
  const v = await paystackVerify(reference);
  if (!v.ok || v.data?.data?.status !== 'success') {
    return res.status(400).json({ error: 'Payment not successful yet', paystack: v.data });
  }
  markPendingDone(reference);
  
  // Wallet top-up
  if (pending.type === 'wallet-topup') {
    if (pending.userId) {
      const w = getWallet(pending.userId);
      updateWallet(pending.userId, { balance: w.balance + pending.amount, totalDeposits: w.totalDeposits + pending.amount });
      addTransaction({ id: reference, userId: pending.userId, title: 'Wallet Funding', subtitle: 'Paystack • MoMo/Card', reference, amount: pending.amount, status: 'success', date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString(), createdAt: Date.now() });
    }
    return res.json({ success: true, type: 'wallet-topup', amount: pending.amount });
  }
  
  // Purchase - call DataMart ONLY after payment verified
  let result;
  try {
    if (pending.service === 'checker') result = await datamartChecker({ examType: pending.bundle.type });
    else if (pending.service === 'mashup') result = await datamartMashup({ phoneNumber: pending.phone, comboCost: pending.bundle.comboCost });
    else if (pending.service === 'airtime') result = await datamartPurchase({ phoneNumber: pending.phone, network: pending.network, capacity: pending.bundle.airtimeAmount, gateway: 'wallet', ref: reference });
    else result = await datamartPurchase({ phoneNumber: pending.phone, network: pending.network, capacity: pending.bundle.capacity, gateway: 'wallet', ref: reference });
  } catch (e) { result = { ok: false, data: { message: e.message } }; }
  
  if (!result.ok) {
    // Payment succeeded but supplier failed - LOG for manual refund / retry
    return res.json({ success: false, payment: 'success', delivery: 'failed', message: 'Payment received but delivery failed. AMG will refund / retry. Contact support with ref: ' + reference, supplier: result.data });
  }
  
  // Success - return checker PIN if any
  const serial = result.data?.serialNumber || result.data?.serial || result.data?.data?.serialNumber;
  const pin = result.data?.pin || result.data?.data?.pin;
  return res.json({ success: true, reference, serialNumber: serial, pin, supplier: result.data });
});

export default router;