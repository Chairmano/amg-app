// backend/lib/paystack.js
// ONLY job: talk to Paystack API
// Returns clean shape so callers never dig into data.data.xxx

function getSecret() {
  const key = process.env.PAYSTACK_SECRET_KEY || '';
  if (!key) throw new Error('PAYSTACK_SECRET_KEY is missing on server');
  return key;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

export async function paystackInit({ email, amountGHS, amount, reference, callback_url, metadata }) {
  // Accept amountGHS OR amount (both in GH₵)
  const ghs = Number(amountGHS ?? amount);

  if (!Number.isFinite(ghs) || ghs <= 0) {
    throw new Error('Enter a valid amount');
  }
  if (Math.round(ghs * 100) !== ghs * 100) {
    throw new Error('Amount must have at most 2 decimal places');
  }
  if (!reference || typeof reference !== 'string') {
    throw new Error('Reference is required');
  }
  if (!isValidEmail(email)) {
    throw new Error('Valid email is required for Paystack');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000); // 15s

  try {
    const r = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${getSecret()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: String(email).trim().toLowerCase(),
        amount: Math.round(ghs * 100), // GH₵ -> pesewas
        reference,
        callback_url,
        currency: 'GHS', // <-- FORCE GHS at Paystack level
        metadata: metadata || {},
      }),
      signal: controller.signal,
    });

    const data = await r.json().catch(() => ({}));

    if (!r.ok || !data.status) {
      throw new Error(data.message || `Paystack init failed (${r.status})`);
    }

    return {
      ok: true,
      status: r.status,
      authorization_url: data.data.authorization_url,
      reference: data.data.reference,
      currency: data.data.currency || 'GHS',
      data, // raw Paystack reply
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function paystackVerify(reference) {
  if (!reference || typeof reference !== 'string') {
    throw new Error('Reference required');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const r = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { 'Authorization': `Bearer ${getSecret()}` },
        signal: controller.signal,
      }
    );

    const data = await r.json().catch(() => ({}));

    if (!r.ok || !data.status) {
      throw new Error(data.message || `Paystack verify failed (${r.status})`);
    }

    // Clean shape - currency is REQUIRED for #5 check
    return {
      ok: true,
      status: r.status,
      paid: data.data.status === 'success',
      paystackStatus: data.data.status, // success / abandoned / failed
      amountGHS: Number(data.data.amount || 0) / 100,
      currency: String(data.data.currency || '').toUpperCase(), // <-- ADDED
      reference: data.data.reference,
      email: data.data.customer?.email || '',
      channel: data.data.channel || '',
      paidAt: data.data.paid_at || null,
      data, // raw reply
    };
  } finally {
    clearTimeout(timeout);
  }
}