import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getQuickPurchaseTransactionStatus,
  validatePaystackPayoutIdentity,
} from '../lib/financial-safety.js';

test('quick purchase remains pending until delivery is confirmed', () => {
  assert.equal(
    getQuickPurchaseTransactionStatus({
      status: 'processing',
      delivery_status: 'processing',
    }),
    'pending'
  );
});

test('quick purchase failure is not counted as a successful sale', () => {
  assert.equal(
    getQuickPurchaseTransactionStatus({
      status: 'delivery_failed',
      delivery_status: 'failed',
    }),
    'delivery_failed'
  );
});

test('only provider-confirmed delivery becomes a successful sale', () => {
  assert.equal(
    getQuickPurchaseTransactionStatus({
      status: 'delivered',
      delivery_status: 'delivered',
    }),
    'success'
  );
});

test('accepts a payout with the exact reference, GHS currency and principal', () => {
  assert.equal(
    validatePaystackPayoutIdentity(
      {
        reference: 'amg-payout-test-123456789',
        currency: 'GHS',
        amountGHS: 125.5,
      },
      {
        payout_reference: 'amg-payout-test-123456789',
        amount: '-125.50',
      }
    ),
    null
  );
});

test('rejects payout reference mismatch', () => {
  assert.match(
    validatePaystackPayoutIdentity(
      {
        reference: 'different-reference',
        currency: 'GHS',
        amountGHS: 125.5,
      },
      {
        payout_reference: 'amg-payout-test-123456789',
        amount: '-125.50',
      }
    ),
    /reference does not match/
  );
});

test('rejects payout currency mismatch', () => {
  assert.match(
    validatePaystackPayoutIdentity(
      {
        reference: 'amg-payout-test-123456789',
        currency: 'USD',
        amountGHS: 125.5,
      },
      {
        payout_reference: 'amg-payout-test-123456789',
        amount: '-125.50',
      }
    ),
    /currency is not GHS/
  );
});

test('rejects missing payout currency instead of assuming GHS', () => {
  assert.match(
    validatePaystackPayoutIdentity(
      {
        reference: 'amg-payout-test-123456789',
        currency: '',
        amountGHS: 125.5,
      },
      {
        payout_reference: 'amg-payout-test-123456789',
        amount: '-125.50',
      }
    ),
    /currency is not GHS/
  );
});

test('rejects a payout amount differing by one pesewa', () => {
  assert.match(
    validatePaystackPayoutIdentity(
      {
        reference: 'amg-payout-test-123456789',
        currency: 'GHS',
        amountGHS: 125.49,
      },
      {
        payout_reference: 'amg-payout-test-123456789',
        amount: '-125.50',
      }
    ),
    /amount does not match/
  );
});
