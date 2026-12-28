import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getQuickPurchaseTransactionStatus,
  shouldRepairCreditedWalletTopup,
  resolveWalletDataNetwork,
  validatePaystackPayoutIdentity,
} from '../lib/financial-safety.js';
import { extractActualProviderCost } from '../lib/provider-cost.js';
import {
  recordBusinessPurchaseLedger,
  recordPaystackPaymentFee,
  recordPaystackWithdrawalFee,
} from '../lib/business-ledger.js';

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

test('delivery status alone confirms a quick purchase even when order status lags', () => {
  assert.equal(
    getQuickPurchaseTransactionStatus({
      status: 'delivery_unknown',
      delivery_status: 'delivered',
    }),
    'success'
  );
});

test('legacy paid purchase with unknown delivery never becomes a successful sale', () => {
  assert.equal(
    getQuickPurchaseTransactionStatus({
      status: 'delivery_unknown',
      payment_status: 'paid',
      delivery_status: 'processing',
    }),
    'pending'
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


test('quick purchase ledger posts revenue and provider cost after delivery, including guest purchases', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rowCount: 1 };
    },
  };

  await recordBusinessPurchaseLedger(client, {
    transactionId: 'txn-quick-1',
    reference: 'AMG-quick-1',
    userId: null,
    service: 'data',
    sellingPrice: 10,
    providerCost: 7.25,
    network: 'YELLO',
    phone: '0240000000',
    sourceType: 'quick_purchase',
  });

  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /'revenue'/);
  assert.match(calls[1].sql, /'provider_cost'/);
  assert.equal(calls[0].params[1], 'data_sale');
  assert.equal(calls[0].params[2], 10);
  assert.equal(calls[1].params[1], 7.25);
  assert.equal(calls[0].params[3], 'quick_purchase');
});

test('zero provider cost does not create a false cost entry', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rowCount: 1 };
    },
  };

  await recordBusinessPurchaseLedger(client, {
    transactionId: 'txn-quick-2',
    reference: 'AMG-quick-2',
    userId: null,
    service: 'checker',
    sellingPrice: 5,
    providerCost: 0,
    checkerType: 'WAEC',
    phone: '0240000000',
    sourceType: 'quick_purchase',
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /'revenue'/);
});

test('records a verified purchase cost above the sale as a loss', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rowCount: 1 };
    },
  };

  await recordBusinessPurchaseLedger(client, {
    transactionId: 'txn-loss',
    reference: 'AMG-loss',
    userId: null,
    service: 'data',
    sellingPrice: 5,
    providerCost: 5.01,
    sourceType: 'quick_purchase',
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[1].params[1], 5.01);
});

test('posts the exact Paystack payment fee in GHS from pesewas', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/SELECT amount, payment_total/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{
            amount: '100.00',
            payment_total: '102.00',
            paystack_fee_estimate: '1.99',
            paystack_fee_rate: '0.0195',
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  };

  const result = await recordPaystackPaymentFee(client, {
    reference: 'AMG-payment-1',
    feePesewas: 200,
    channel: 'mobile_money',
  });

  assert.equal(result.confirmed, true);
  assert.equal(result.feeGHS, 2);
  assert.equal(calls.length, 4);
  assert.match(calls[0].sql, /SELECT amount, payment_total/);
  assert.match(calls[1].sql, /paystack_payment_fee_recovery/);
  assert.equal(calls[1].params[1], 2);
  assert.match(calls[2].sql, /paystack_fee_status = 'confirmed'/);
  assert.equal(calls[2].params[1], 2);
  assert.match(calls[3].sql, /paystack_payment_processing_fee/);
  assert.equal(calls[3].params[1], 2);
});

test('missing Paystack fee is marked unavailable, not zero', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/SELECT amount, payment_total/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{
            amount: '5.00',
            payment_total: null,
            paystack_fee_estimate: null,
            paystack_fee_rate: null,
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  };

  const result = await recordPaystackPaymentFee(client, {
    reference: 'AMG-payment-2',
    feePesewas: null,
  });

  assert.equal(result.confirmed, false);
  assert.equal(result.feeGHS, null);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /SELECT amount, payment_total/);
  assert.match(calls[1].sql, /paystack_fee_status = 'unavailable'/);
});


test('zero Paystack fee is confirmed and written as zero to clear stale fee entries', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/SELECT amount, payment_total/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{
            amount: '100.00',
            payment_total: '102.00',
            paystack_fee_estimate: '1.99',
            paystack_fee_rate: '0.0195',
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  };

  const result = await recordPaystackPaymentFee(client, {
    reference: 'AMG-payment-zero-fee',
    feePesewas: 0,
    channel: 'mobile_money',
  });

  assert.equal(result.confirmed, true);
  assert.equal(result.feeGHS, 0);
  assert.equal(calls.length, 4);
  assert.match(calls[1].sql, /paystack_payment_fee_recovery/);
  assert.equal(calls[1].params[1], 2);
  assert.equal(calls[2].params[1], 0);
  assert.match(calls[3].sql, /paystack_payment_processing_fee/);
  assert.equal(calls[3].params[1], 0);
});


test('records a verified Paystack payout fee even before withdrawal revenue is earned', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rowCount: 1, rows: [{ id: 'withdrawal-1' }] };
    },
  };

  const result = await recordPaystackWithdrawalFee(client, {
    transactionId: 'withdrawal-1',
    payoutReference: 'amg-payout-123456789',
    feePesewas: 150,
    transferStatus: 'failed',
  });

  assert.equal(result.confirmed, true);
  assert.equal(result.feeGHS, 1.5);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /payout_fee_status = 'confirmed'/);
  assert.equal(calls[0].params[1], 1.5);
  assert.match(calls[1].sql, /paystack_withdrawal_transfer_fee/);
  assert.equal(calls[1].params[1], 1.5);
  assert.equal(calls[1].params[2], 'withdrawal-1');
});

test('a missing payout fee is marked unavailable without inventing an expense', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rowCount: 1 };
    },
  };

  const result = await recordPaystackWithdrawalFee(client, {
    transactionId: 'withdrawal-2',
    payoutReference: 'amg-payout-223456789',
    feePesewas: null,
    transferStatus: 'pending',
  });

  assert.equal(result.confirmed, false);
  assert.equal(result.feeGHS, null);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /payout_fee_status = 'unavailable'/);
});

test('a verified zero payout fee is stored and clears any stale non-zero fee', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rowCount: 1, rows: [{ id: 'withdrawal-3' }] };
    },
  };

  const result = await recordPaystackWithdrawalFee(client, {
    transactionId: 'withdrawal-3',
    payoutReference: 'amg-payout-323456789',
    feePesewas: 0,
    transferStatus: 'success',
  });

  assert.equal(result.confirmed, true);
  assert.equal(result.feeGHS, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].params[1], 0);
  assert.equal(calls[1].params[1], 0);
});


test('confirms actual provider cost only when balance movement agrees with reported price', () => {
  const evidence = extractActualProviderCost({
    status: 'success',
    data: { price: 3.99, balanceBefore: 35.68, balanceAfter: 31.69 },
  });
  assert.equal(evidence.status, 'confirmed');
  assert.equal(evidence.actualProviderCost, 3.99);
  assert.equal(evidence.balanceDelta, 3.99);
});

test('does not treat a reported provider price alone as actual cash debit', () => {
  const evidence = extractActualProviderCost({
    status: 'success',
    data: { price: 3.99, orderStatus: 'pending' },
  });
  assert.equal(evidence.status, 'reported_only');
  assert.equal(evidence.actualProviderCost, null);
});

test('rejects provider charge evidence when price differs from balance movement', () => {
  const evidence = extractActualProviderCost({
    status: 'success',
    data: { price: 4.10, balanceBefore: 35.68, balanceAfter: 31.69 },
  });
  assert.equal(evidence.status, 'mismatch');
  assert.equal(evidence.actualProviderCost, null);
  assert.equal(evidence.balanceDelta, 3.99);
});

test('keeps missing provider charge evidence unknown instead of zero', () => {
  const evidence = extractActualProviderCost({
    status: 'success',
    data: { orderStatus: 'pending' },
  });
  assert.equal(evidence.status, 'unavailable');
  assert.equal(evidence.actualProviderCost, null);
});

test('supports wallet clients sending service=data and a selected MTN network', () => {
  assert.equal(resolveWalletDataNetwork({ service: 'data', network: 'MTN' }), 'YELLO');
});

test('keeps compatibility with wallet clients sending service=MTN', () => {
  assert.equal(resolveWalletDataNetwork({ service: 'MTN' }), 'YELLO');
});

test('does not guess a wallet data network when service is data but network is missing', () => {
  assert.equal(resolveWalletDataNetwork({ service: 'data' }), null);
});

test('repairs a stale payment flag only for an already-credited wallet top-up', () => {
  assert.equal(shouldRepairCreditedWalletTopup({ status: 'done', payment_status: 'pending' }), true);
  assert.equal(shouldRepairCreditedWalletTopup({ status: 'done', payment_status: 'paid' }), false);
  assert.equal(shouldRepairCreditedWalletTopup({ status: 'pending', payment_status: 'pending' }), false);
});
