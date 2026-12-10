// backend/routes/paystack.js - FIXED
import express from 'express';
import { query, initDB } from '../lib/db.js';

const router = express.Router();
const PAYSTACK_SECRET = process.env.PAYSTACK_SECRET_KEY || '';
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://amg-app-frontend.vercel.app';

// --- Shared init logic: works for logged-in AND guest ---
async function handleInit(req, res) {
  await initDB();
  const { amount, amountGHS, phone, email, service, bundle, network, purpose } = req.body;
  const numAmount = Number(amount ?? amountGHS);
  if (!PAYSTACK_SECRET) return res.status(500).json({ error: 'Paystack not configured on server' });
  if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'Enter a valid amount' });

  // Normalize service: wallet-topup -> wallet, data/airtime/checker stay as-is
  let normService = (service || purpose || 'wallet').toLowerCase();
  if (normService.includes('wallet') || normService.includes('topup') || normService.includes('top-up')) normService = 'wallet';

  const userEmail = (email || req.user?.email || 'customer@amg.com').toLowerCase();
  const userPhone = phone || req.user?.phone || '';
  const reference = `AMG-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  // Find user if they exist (by email, then phone) - guest = null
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

    // Wallet -> back to wallet.html, Data/Checker -> back to verify.html
    const callback_url = normService === 'wallet'
      ? `${FRONTEND_URL}/wallet.html?reference=${reference}`
      : `${FRONTEND_URL}/verify.html?ref=${reference}`;

    const payRes = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: userEmail, amount: Math.round(numAmount * 100), reference, callback_url,
        metadata: { userId: userId || '', phone: userPhone, service: normService, network: network || '' },
      }),
    });
    const data = await payRes.json();
    if (!data.status) return res.status(400).json({ error: data.message || 'Paystack init failed' });

    // Return BOTH shapes so old + new frontend both work
    res.json({
      success: true,
      authorization_url: data.data.authorization_url,
      data: { authorization_url: data.data.authorization_url, reference: data.data.reference },
      reference: data.data.reference,
    });
  } catch (e) {
    console.error('Paystack init error:', e.message);
    res.status(500).json({ error: 'Failed to start payment' });
  }
}

// BOTH URLs work - fixes /init vs /initialize 404
router.post('/init', handleInit);
router.post('/initialize', handleInit);

// --- Shared verify logic ---
async function handleVerify(req, res) {
  await initDB();
  const reference = req.params.reference || req.query.reference || req.query.ref || req.query.trxref || req.body?.reference;
  if (!reference) return res.status(400).json({ success: false, error: 'Reference required' });
  if (!PAYSTACK_SECRET) return res.status(500).json({ success: false, error: 'Paystack not configured' });

  try {
    const pending = await query('SELECT * FROM pending_payments WHERE reference = $1', [reference]);
    if (!pending.rows.length) return res.status(404).json({ success: false, error: 'Payment not found' });
    const row = pending.rows[0];
    if (row.status === 'done') return res.json({ success: true, message: 'Payment already verified', amount: Number(row.amount) });

    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET}` },
    });
    const data = await verifyRes.json();
    if (!data.status || data.data.status !== 'success') return res.status(400).json({ success: false, error: 'Payment not successful yet' });

    const paidAmount = Number(data.data.amount) / 100;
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
    // TODO: plug real provider here. For now record as delivered-pending so admin can fulfil.
    if (row.user_id) {
      await query(`INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [`txn-${Date.now()}`, row.user_id, svc, `${svc} Purchase`, `To ${row.phone || ''}`, reference, -paidAmount, 'success']);
    }
    await query("UPDATE pending_payments SET status = 'done' WHERE reference = $1", [reference]);
    // Checker: frontend expects serialNumber/pin - return placeholder until provider wired
    return res.json({ success: true, type: svc, message: 'Payment confirmed. Order recorded.', amount: paidAmount, service: svc });

  } catch (e) {
    console.error('Paystack verify error:', e.message);
    res.status(500).json({ success: false, error: 'Verification failed. Try again.' });
  }
}

// ALL 3 verify shapes work, NO auth required (reference is the secret)
router.get('/verify/:reference', handleVerify);
router.get('/verify', handleVerify);
router.post('/verify', handleVerify);

export default router;