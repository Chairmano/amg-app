// backend/routes/buy.js
// ONLY job: buy a service using wallet balance
import express from 'express';
import { authRequired } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

// Provider - optional. If provider file exists, we try it.
// If not, purchase is recorded as successful (wallet-only mode).
let buyFromProvider = null;
try {
  const m = await import('../lib/datamart.js');
  buyFromProvider = m.buyFromProvider || m.buyBundle || null;
} catch {
  try {
    const m2 = await import('../lib/provider.js');
    buyFromProvider = m2.buyFromProvider || m2.buyBundle || null;
  } catch {
    buyFromProvider = null;
  }
}

// POST /api/buy
// Body: { service, amount, phone, bundleName, meterNumber, ... }
// service: 'data' | 'airtime' | 'electricity' | 'tv' | 'mashup' | 'checker'
router.post('/', authRequired, async (req, res) => {
  await initDB();

  const { service, amount, phone, bundleName, meterNumber } = req.body;
  const numAmount = Number(amount);

  if (!service) {
    return res.status(400).json({ error: 'Service is required' });
  }
  if (!numAmount || numAmount <= 0) {
    return res.status(400).json({ error: 'Enter a valid amount' });
  }
  if (!phone || String(phone).length < 9) {
    return res.status(400).json({ error: 'Enter a valid phone / meter number' });
  }

  try {
    // 1. Check wallet
    const userRes = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const user = userRes.rows[0];

    if (numAmount > Number(user.balance)) {
      return res.status(400).json({ error: 'Insufficient balance. Please top up your wallet.' });
    }

    // 2. Try provider (if configured)
    let providerResult = { success: true };
    if (buyFromProvider) {
      try {
        providerResult = await buyFromProvider({
          service,
          amount: numAmount,
          phone: String(phone),
          bundleName,
          meterNumber,
          userId: user.id,
        });
        if (providerResult && providerResult.success === false) {
          return res.status(400).json({ error: providerResult.message || 'Provider failed. Balance not deducted.' });
        }
      } catch (e) {
        console.error('Provider error:', e.message);
        return res.status(502).json({ error: 'Provider is down. Balance not deducted. Try again.' });
      }
    }

    // 3. Deduct wallet
    const newBalance = Number(user.balance) - numAmount;
    const newSpent = Number(user.total_spent || 0) + numAmount;

    await query(
      'UPDATE users SET balance = $1, total_spent = $2 WHERE id = $3',
      [newBalance, newSpent, user.id]
    );

    // 4. Record transaction
    const reference = `AMG-BUY-${String(Date.now()).slice(-6)}`;
    const title = bundleName || `${service} Purchase`;

    await query(
      `INSERT INTO transactions (id, user_id, type, title, subtitle, reference, amount, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        `txn-${Date.now()}`,
        user.id,
        service,
        title,
        `To ${phone}`,
        reference,
        -numAmount,
        'success',
      ]
    );

    res.json({
      success: true,
      message: `${title} successful`,
      reference,
      balance: newBalance,
    });
  } catch (e) {
    console.error('Buy error:', e.message);
    res.status(500).json({ error: 'Purchase failed. Try again.' });
  }
});

export default router;