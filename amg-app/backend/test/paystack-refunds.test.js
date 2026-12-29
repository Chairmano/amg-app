import test from 'node:test';
import assert from 'node:assert/strict';

import {
  makePaystackRefundReference,
  normalizePaystackRefundStatus,
} from '../lib/paystack-refunds.js';

test('Paystack refund reference is deterministic and valid', () => {
  const first = makePaystackRefundReference('AMG-test-payment-123');
  const second = makePaystackRefundReference('AMG-test-payment-123');
  assert.equal(first, second);
  assert.match(first, /^[A-Z0-9_-]{8,64}$/);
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
