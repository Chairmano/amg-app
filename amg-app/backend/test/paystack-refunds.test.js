import test from 'node:test';
import assert from 'node:assert/strict';

import {
  keepNewestPaystackRefundStatus,
  makePaystackRefundReference,
  normalizePaystackRefundStatus,
  requestPaystackRefund,
} from '../lib/paystack-refunds.js';

test('Paystack refund reference is deterministic and valid', () => {
  const first = makePaystackRefundReference('AMG-test-payment-123');
  const second = makePaystackRefundReference('AMG-test-payment-123');
  assert.equal(first, second);
  assert.match(first, /^[A-Z0-9_-]{8,64}$/i);
});

test('different payments receive different refund references', () => {
  assert.notEqual(
    makePaystackRefundReference('AMG-payment-one'),
    makePaystackRefundReference('AMG-payment-two')
  );
});

test('empty payment reference is rejected', () => {
  assert.throws(() => makePaystackRefundReference('  '), /payment reference is required/i);
});

test('refund statuses are normalized without treating unknown status as processed', () => {
  assert.equal(normalizePaystackRefundStatus('PROCESSING'), 'processing');
  assert.equal(normalizePaystackRefundStatus('needs-attention'), 'needs-attention');
  assert.equal(normalizePaystackRefundStatus('processed'), 'processed');
  assert.equal(normalizePaystackRefundStatus('unknown'), 'pending');
});

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
  };
}

function mockPaystack(t, handler) {
  const originalFetch = globalThis.fetch;
  const originalSecret = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_mock_only';
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = originalSecret;
  });
}

test('creates a full-amount GHS refund using the saved payment reference and stable refund reference', async t => {
  const calls = [];
  mockPaystack(t, async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === 'GET') return response({ status: true, data: [] });
    const body = JSON.parse(options.body);
    assert.equal(body.transaction, 'AMG-payment-123');
    assert.equal(body.amount, 15800);
    assert.equal(body.currency, 'GHS');
    assert.equal(body.reference, makePaystackRefundReference('AMG-payment-123'));
    assert.match(options.headers.Authorization, /^Bearer sk_test_mock_only$/);
    return response({
      status: true,
      data: { reference: body.reference, status: 'pending', amount: 15800 },
    });
  });

  const refund = await requestPaystackRefund({
    paymentReference: 'AMG-payment-123',
    amountPesewas: 15800,
  });

  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /GET|refund\?reference=/i);
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(refund.status, 'pending');
  assert.equal(refund.amountPesewas, 15800);
});

test('retrieves an existing refund and does not submit a second refund', async t => {
  const calls = [];
  const refundReference = makePaystackRefundReference('AMG-payment-existing');
  mockPaystack(t, async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return response({
      status: true,
      data: [{ reference: refundReference, status: 'processing', amount: 9000 }],
    });
  });

  const refund = await requestPaystackRefund({
    paymentReference: 'AMG-payment-existing',
    amountPesewas: 9000,
  });

  assert.equal(calls.length, 1);
  assert.equal(refund.reference, refundReference);
  assert.equal(refund.status, 'processing');
});

test('handles Paystack duplicate-reference conflict by retrieving the original refund', async t => {
  const calls = [];
  const refundReference = makePaystackRefundReference('AMG-payment-race');
  mockPaystack(t, async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === 'GET') {
      return response({
        status: true,
        data: calls.length === 1 ? [] : [
          { reference: refundReference, status: 'pending', amount: 12500 },
        ],
      });
    }
    return response({
      status: false,
      message: 'A refund with this reference already exists',
    }, 409);
  });

  const refund = await requestPaystackRefund({
    paymentReference: 'AMG-payment-race',
    amountPesewas: 12500,
  });

  assert.equal(calls.length, 3);
  assert.equal(refund.reference, refundReference);
  assert.equal(refund.status, 'pending');
});

test('rejects invalid refund amounts before making a Paystack request', async t => {
  let calls = 0;
  mockPaystack(t, async () => {
    calls += 1;
    return response({ status: true, data: [] });
  });

  await assert.rejects(
    requestPaystackRefund({
      paymentReference: 'AMG-invalid-refund',
      amountPesewas: 0,
    }),
    /positive integer in pesewas/
  );
  assert.equal(calls, 0);
});

test('late or duplicate refund webhooks cannot move refund status backwards', () => {
  assert.equal(keepNewestPaystackRefundStatus('processing', 'pending'), 'processing');
  assert.equal(keepNewestPaystackRefundStatus('processed', 'pending'), 'processed');
  assert.equal(keepNewestPaystackRefundStatus('processed', 'failed'), 'processed');
  assert.equal(keepNewestPaystackRefundStatus('needs-attention', 'processing'), 'needs-attention');
});

test('refund statuses can advance through the documented lifecycle', () => {
  assert.equal(keepNewestPaystackRefundStatus('requesting', 'pending'), 'pending');
  assert.equal(keepNewestPaystackRefundStatus('pending', 'processing'), 'processing');
  assert.equal(keepNewestPaystackRefundStatus('processing', 'processed'), 'processed');
});
