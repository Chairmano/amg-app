import express from 'express';
import { authRequired } from '../lib/auth.js';

const router = express.Router();

// In-memory wallet for now - will move to DB later
// Each user gets a wallet object
const wallets = new Map();

function getOrCreateWallet(userId) {
  if (!wallets.has(userId)) {
    wallets.set(userId, {
      userId,
      balance: 250.00,
      totalDeposits: 1850.00,
      totalSpent: 1600.00,
      transactions: [
        { id: '1', type: 'deposit', title: 'Wallet Funding', subtitle: 'Mobile Money Deposit', reference: 'AMG-WAL-928374', date: '26 Jul 2026', time: '10:42 AM', amount: 100.00, status: 'success' },
        { id: '2', type: 'data', title: 'Data Bundle', subtitle: 'MTN • 5GB', reference: 'AMG-DAT-827361', date: '26 Jul 2026', time: '09:15 AM', amount: -20.00, status: 'success' },
        { id: '3', type: 'electricity', title: 'Electricity Bill', subtitle: 'ECG • Prepaid', reference: 'AMG-ECG-738291', date: '25 Jul 2026', time: '06:30 PM', amount: -50.00, status: 'success' }
      ]
    });
  }
  return wallets.get(userId);
}

// GET /api/wallet/me - Get my wallet
router.get('/me', authRequired, (req, res) => {
  const wallet = getOrCreateWallet(req.user.id || req.user.email || 'demo-user');
  res.json({
    balance: wallet.balance,
    totalDeposits: wallet.totalDeposits,
    totalSpent: wallet.totalSpent,
    currency: 'GHS'
  });
});

// POST /api/wallet/withdraw - Request withdrawal
router.post('/withdraw', authRequired, (req, res) => {
  const { amount, phone } = req.body;
  const numAmount = Number(amount);

  if (!numAmount || numAmount <= 0) {
    return res.status(400).json({ error: 'Enter a valid withdrawal amount' });
  }
  if (!phone || phone.length < 9) {
    return res.status(400).json({ error: 'Enter a valid Mobile Money number' });
  }

  const wallet = getOrCreateWallet(req.user.id || req.user.email || 'demo-user');

  if (numAmount > wallet.balance) {
    return res.status(400).json({ error: 'Insufficient balance' });
  }

  wallet.balance -= numAmount;
  wallet.totalSpent += numAmount;
  wallet.transactions.unshift({
    id: Date.now().toString(),
    type: 'withdraw',
    title: 'Wallet Withdrawal',
    subtitle: `To ${phone}`,
    reference: `AMG-WDL-${Date.now().toString().slice(-6)}`,
    date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    amount: -numAmount,
    status: 'pending'
  });

  res.json({
    success: true,
    message: `Withdrawal of GH₵ ${numAmount.toFixed(2)} to ${phone} requested. You will receive it shortly.`,
    balance: wallet.balance
  });
});

// POST /api/wallet/credit - Internal: credit wallet after Paystack top-up
router.post('/credit', (req, res) => {
  const { userId, amount, reference } = req.body;
  const wallet = getOrCreateWallet(userId || 'demo-user');
  const numAmount = Number(amount) || 0;
  wallet.balance += numAmount;
  wallet.totalDeposits += numAmount;
  wallet.transactions.unshift({
    id: Date.now().toString(),
    type: 'deposit',
    title: 'Wallet Funding',
    subtitle: 'Mobile Money Deposit',
    reference: reference || `AMG-WAL-${Date.now().toString().slice(-6)}`,
    date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    amount: numAmount,
    status: 'success'
  });
  res.json({ success: true, balance: wallet.balance });
});

export default router;