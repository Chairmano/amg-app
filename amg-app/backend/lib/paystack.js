// backend/lib/paystack.js
export async function paystackInit({ email, amountGHS, reference, callback_url, metadata }) {
  const r = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email || 'customer@amg.com',
      amount: Math.round(Number(amountGHS) * 100), // pesewas
      reference,
      callback_url,
      metadata
    })
  });
  const data = await r.json();
  return { status: r.status, ok: r.ok, data };
}

export async function paystackVerify(reference) {
  const r = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
    headers: { 'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}` }
  });
  const data = await r.json();
  return { status: r.status, ok: r.ok, data };
}