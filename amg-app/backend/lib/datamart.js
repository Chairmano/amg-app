// backend/lib/datamart.js - REAL DataMart API
const BASE = String(process.env.DATAMART_BASE || 'https://api.datamartgh.shop').replace(/\/+$/, '');

function headers() {
  return {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'X-API-Key': process.env.DATAMART_API_KEY,
    'X-API-Secret': process.env.DATAMART_API_SECRET,
  };
}

export async function datamartBalance() {
  const apiKey = String(process.env.DATAMART_API_KEY || '').trim();
  const apiSecret = String(process.env.DATAMART_API_SECRET || '').trim();
  if (!apiKey || !apiSecret) {
    const error = new Error('DataMart API credentials are missing from the backend environment.');
    error.code = 'DATAMART_CREDENTIALS_MISSING';
    throw error;
  }

  const host = (() => { try { return new URL(BASE).host; } catch { return 'configured provider host'; } })();

  const requestBalance = async endpoint => {
    const r = await fetch(`${BASE}${endpoint}`, {
      method: 'GET',
      headers: headers(),
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    const body = await r.text().catch(() => '');
    let data = {}, parseError = false;
    try { data = body ? JSON.parse(body) : {}; } catch { parseError = true; }
    return {
      status: r.status, ok: r.ok, data, parseError,
      contentType: r.headers.get('content-type') || '', endpoint, host
    };
  };

  // The supplied docs name the operation GET /balance. The purchase and
  // checker routes on this same API host live under /api/developer/.
  // If the root path is not mounted, retry the same operation in that
  // documented developer namespace rather than treating a route 404 as a
  // credential failure or displaying an invented wallet amount.
  const direct = await requestBalance('/balance');
  if (direct.status !== 404) {
    return { ...direct, attemptedEndpoints: ['/balance'] };
  }

  const developer = await requestBalance('/api/developer/balance');
  return {
    ...developer,
    attemptedEndpoints: ['/balance', '/api/developer/balance'],
    previousStatus: direct.status
  };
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