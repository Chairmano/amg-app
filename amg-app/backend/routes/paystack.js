// backend/routes/paystack.js - FIXED - uses lib/paystack.js helper
// ONLY job: start Paystack payment + verify Paystack payment
import express from 'express';
import { query, initDB } from '../lib/db.js';
import { paystackInit, paystackVerify } from '../lib/paystack.js';

const router = express.Router();
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://amg-app-frontend.vercel.app';

// --- Shared init: logged-in AND guest ---
async function handleInit(req, res) {
  await initDB();
  const { amount, amountGHS, phone, email, service, bundle, network, purpose } = req.body;
  const numAmount = Number(amount ?? amountGHS);
  if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Enter a valid amount' });

  // wallet-topup / top-up -> wallet, everything else stays (data, airtime, checker...)
  let normService = (service || purpose || 'wallet').toLowerCase();
  if (normService.includes('wallet') || normService.includes('topup') || normService.includes('top-up')) normService = 'wallet';

  const userEmail = (email || req.user?.email || 'customer@amg.com').toLowerCase();
  const userPhone = phone || req.user?.phone || '';
  const reference = `AMG-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  // Find user if they exist (by email, then phone). Guest = null.
  let userId = req.user?.id || null;
  if (!userId && userEmail !== 'customer@amg.com') {
    const r = await query('SELECT id FROM users WHERE email = $1', [userEmail]);
    if (r.rows.length) userId = r.rows[0].id;
  }
  if (!userId && userPhone) {
    const r = await query('SELECT id FROM users WHERE phone = $1', [userPhone]);
    if (r.rows.length) userId = r.rows[0].id;
  }

  try {
    await query(
      `INSERT INTO pending_payments (reference, user_id, email, phone, amount, service, bundle, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [reference, userId, userEmail, userPhone, numAmount, normService, JSON.stringify(bundle || {}), 'pending']
    );

    // Wallet -> wallet.html, Data/Checker -> verify.html
    const callback_url = normService === 'wallet'
      ? `${FRONTEND_URL}/wallet.html?reference=${reference}`
      : `${FRONTEND_URL}/verify.html?ref=${reference}`;

    const result = await paystackInit({
      email: userEmail,
      amountGHS: numAmount,
      reference,
      callback_url,
      metadata: { userId: userId || '', phone: userPhone, service: normService, network: network || '' },
    });

    res.json({
      success: true,
      authorization_url: result.authorization_url,
      data: { authorization_url: result.authorization_url, reference: result.reference },
      reference: result.reference,
    });
  } catch (e) {
    console.error('Paystack init error:', e.message);
    res.status(500).json({ error: e.message || 'Failed to start payment' });
  }
}

// BOTH URLs - fixes frontend calling /initialize while backend had /init
router.post('/init', handleInit);
router.post('/initialize', handleInit);

// --- Shared verify: all 3 frontend shapes, NO auth (reference is the secret) ---
async function handleVerify(req, res) {
  await initDB();
  const reference = req.params.reference || req.query.reference || req.query.ref || req.query.trxref || req.body?.reference;
  if (!reference) return res.status(400).json({ success: false, error: 'Reference required' });

  try {
    const pending = await query('SELECT * FROM pending_payments WHERE reference = $1', [reference]);
    if (!pending.rows.length) return res.status(404).json({ success: false, error: 'Payment not found' });
    const row = pending.rows[0];
    if (row.status === 'done') return res.json({ success: true, message: 'Payment already verified', amount: Number(row.amount) });

    const verified = await paystackVerify(reference);
    if (!verified.paid) return res.status(400).json({ success: false, error: 'Payment not successful yet' });

    const paidAmount = verified.amountGHS;
    const svc = (row.service || 'wallet').toLowerCase();

    // --- WALLET: credit wallet ---
    if (svc === 'wallet') {
      let user = null;
      if (row.user_id) { const r = await query('SELECT * FROM users WHERE id = $1', [row.user_id]); user = r.rows[0]; }
      if (!user && row.email) { const r = await query('SELECT * FROM users WHERE email = $1', [row.email]); user = r.rows[0]; }
      if (!user) return res.status(404).json({ success: false, error: 'User not found for wallet top-up' });

      const newBalance = Number(user.balance) + paidAmount;
      const newDeposits = Number(user.total_deposits || 0) + paidAmount;
      await query('UPDATE users SET balance = $1, total_deposits = $2 WHERE id = $3', [newBalance, newDeposits, user.id]);
      await query(`INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [`txn-${Date.now()}`, user.id, 'deposit', 'Wallet Funding', 'Paystack / Mobile Money', reference, paidAmount, 'success']);
      await query("UPDATE pending_payments SET status = 'done' WHERE reference = $1", [reference]);
      return res.json({ success: true, type: 'wallet-topup', message: `GH₵ ${paidAmount.toFixed(2)} added to wallet`, balance: newBalance, amount: paidAmount });
    }

    // --- DATA / CHECKER / AIRTIME: record purchase, DO NOT credit wallet ---
    if (row.user_id) {
      await query(`INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [`txn-${Date.now()}`, row.user_id, svc, `${svc} Purchase`, `To ${row.phone || ''}`, reference, -paidAmount, 'success']);
    }
    await query("UPDATE pending_payments SET status = 'done' WHERE reference = $1", [reference]);
    return res.json({ success: true, type: svc, service: svc, message: 'Payment confirmed. Order recorded.', amount: paidAmount });

  } catch (e) {
    console.error('Paystack verify error:', e.message);
    res.status(500).json({ success: false, error: 'Verification failed. Try again.' });
  }
}

// ALL 3 verify shapes
router.get('/verify/:reference', handleVerify);
router.get('/verify', handleVerify);
router.post('/verify', handleVerify);

export default router;