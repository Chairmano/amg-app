// backend/lib/paystack.js - FIXED - single Paystack helper, used by all routes
// Returns a clean shape so callers never have to dig into data.data.xxx

function getSecret() {
  const key = process.env.PAYSTACK_SECRET_KEY || '';
  if (!key) throw new Error('PAYSTACK_SECRET_KEY is missing on server');
  return key;
}

export async function paystackInit({ email, amountGHS, amount, reference, callback_url, metadata }) {
  // Accept amountGHS OR amount (both in GH₵) - frontend/backend send different names
  const ghs = Number(amountGHS ?? amount);
  if (!ghs || ghs <= 0) throw new Error('Enter a valid amount');

  const r = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${getSecret()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email || 'customer@amg.com',
      amount: Math.round(ghs * 100), // GH₵ -> pesewas
      reference,
      callback_url,
      metadata: metadata || {},
    }),
  });

  const data = await r.json().catch(() => ({}));

  if (!r.ok || !data.status) {
    throw new Error(data.message || `Paystack init failed (${r.status})`);
  }

  // Clean shape + old shape for backward compat
  return {
    ok: true,
    status: r.status,
    authorization_url: data.data.authorization_url,
    reference: data.data.reference,
    data, // raw Paystack reply, if you ever need it
  };
}

export async function paystackVerify(reference) {
  if (!reference) throw new Error('Reference required');

  const r = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
    headers: { 'Authorization': `Bearer ${getSecret()}` },
  });

  const data = await r.json().catch(() => ({}));

  if (!r.ok || !data.status) {
    throw new Error(data.message || `Paystack verify failed (${r.status})`);
  }

  // Clean shape
  return {
    ok: true,
    status: r.status,
    paid: data.data.status === 'success',
    paystackStatus: data.data.status, // success / abandoned / failed
    amountGHS: Number(data.data.amount || 0) / 100,
    reference: data.data.reference,
    email: data.data.customer?.email || '',
    data, // raw reply
  };
}