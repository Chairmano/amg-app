export function keepNewestPaystackRefundStatus(currentStatus, incomingStatus) {
  const statusRank = {
    not_requested: 0,
    requesting: 1,
    needs_review: 1,
    pending: 2,
    processing: 3,
    'needs-attention': 4,
    failed: 4,
    processed: 5,
  };
  const current = String(currentStatus || 'not_requested');
  const incoming = String(incomingStatus || 'pending');
  return (statusRank[current] ?? 0) > (statusRank[incoming] ?? 0)
    ? current
    : incoming;
}

import crypto from 'node:crypto';

const PAYSTACK_BASE = 'https://api.paystack.co';

export function makePaystackRefundReference(paymentReference) {
  const source = String(paymentReference || '').trim();
  if (!source) throw new Error('A payment reference is required for a refund.');
  const digest = crypto.createHash('sha256').update(source).digest('hex').slice(0, 32);
  return `AMG-RFD-${digest}`;
}

export function normalizePaystackRefundStatus(value) {
  const status = String(value || '').trim().toLowerCase();
  return [
    'pending',
    'processing',
    'needs-attention',
    'failed',
    'processed',
  ].includes(status) ? status : 'pending';
}

async function paystackRefundRequest(path, options = {}) {
  const secret = String(process.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!secret) throw new Error('PAYSTACK_SECRET_KEY is not configured.');

  const response = await fetch(`${PAYSTACK_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(20000),
  });

  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, statusCode: response.status, body };
}

function refundResult(item, fallbackReference) {
  const data = item && typeof item === 'object' ? item : {};
  return {
    reference: String(data.reference || fallbackReference),
    status: normalizePaystackRefundStatus(data.status),
    amountPesewas: Number.isSafeInteger(Number(data.amount))
      ? Number(data.amount)
      : null,
    response: data,
  };
}

async function findRefund(reference) {
  const result = await paystackRefundRequest(
    `/refund?reference=${encodeURIComponent(reference)}`,
    { method: 'GET' }
  );

  if (!result.ok || result.body?.status !== true) {
    const error = new Error(result.body?.message || 'Could not check the existing refund.');
    error.statusCode = result.statusCode;
    throw error;
  }

  const rows = Array.isArray(result.body.data) ? result.body.data : [];
  const match = rows.find(item =>
    String(item?.reference || '').toLowerCase() === reference.toLowerCase()
  );

  return match ? refundResult(match, reference) : null;
}

// Uses a deterministic Paystack refund reference. A retry after a timeout
// first checks the existing refund, preventing a second customer refund.
export async function requestPaystackRefund({
  paymentReference,
  amountPesewas,
}) {
  const transaction = String(paymentReference || '').trim();
  const amount = Number(amountPesewas);
  if (!transaction) throw new Error('The original payment reference is missing.');
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('The refund amount must be a positive integer in pesewas.');
  }

  const reference = makePaystackRefundReference(transaction);
  const existing = await findRefund(reference);
  if (existing) return existing;

  const result = await paystackRefundRequest('/refund', {
    method: 'POST',
    body: JSON.stringify({
      transaction,
      amount,
      currency: 'GHS',
      reference,
      customer_note: 'Refund for an AMG order that could not be delivered.',
      merchant_note: `AMG automatic delivery-failure refund for ${transaction}`,
    }),
  });

  if (result.statusCode === 409) {
    const duplicate = await findRefund(reference);
    if (duplicate) return duplicate;
  }

  if (!result.ok || result.body?.status !== true) {
    const error = new Error(result.body?.message || 'Paystack could not queue the refund.');
    error.statusCode = result.statusCode;
    error.providerBody = result.body;
    throw error;
  }

  return refundResult(result.body.data, reference);
}
