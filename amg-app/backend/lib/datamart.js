// backend/lib/datamart.js - REAL DataMart API
const BASE = process.env.DATAMART_BASE || 'https://api.datamartgh.shop';

function headers() {
  return {
    'Content-Type': 'application/json',
    'X-API-Key': process.env.DATAMART_API_KEY,
    'X-API-Secret': process.env.DATAMART_API_SECRET,
  };
}

export async function datamartBalance() {
  const r = await fetch(`${BASE}/api/developer/balance`, {
    headers: headers(),
    signal: AbortSignal.timeout(8000),
    cache: 'no-store'
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, data };
}

export async function datamartPurchase({ phoneNumber, network, capacity, gateway = 'wallet', ref }) {
  const r = await fetch(`${BASE}/api/developer/purchase`, {
    method: 'POST',
    headers: { ...headers(), 'X-Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ phoneNumber, network, capacity: String(capacity), gateway, ref })
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, data };
}

export async function datamartChecker({ examType }) {
  // DataMart checker endpoint - adjust if your DataMart docs differ
  const r = await fetch(`${BASE}/api/developer/checker`, {
    method: 'POST',
    headers: { ...headers(), 'X-Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ examType, ref: `${process.env.REF_PREFIX || 'AMG-'}${Date.now()}` })
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, data };
}

export async function datamartMashup({ phoneNumber, comboCost }) {
  const r = await fetch(`${BASE}/api/developer/mashup`, {
    method: 'POST',
    headers: { ...headers(), 'X-Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ phoneNumber, network: 'YELLO', comboCost: String(comboCost), ref: `${process.env.REF_PREFIX || 'AMG-'}${Date.now()}` })
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, data };
}