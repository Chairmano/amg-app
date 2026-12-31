import test from 'node:test';
import assert from 'node:assert/strict';
import { paystackInit } from '../lib/paystack.js';

test('Paystack initialization converts GHS to pesewas despite floating-point noise', async () => {
  const previousFetch = globalThis.fetch;
  const previousSecret = process.env.PAYSTACK_SECRET_KEY;
  let requestBody;

  process.env.PAYSTACK_SECRET_KEY = 'sk_test_placeholder';
  globalThis.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        status: true,
        data: {
          authorization_url: 'https://checkout.paystack.com/example',
          reference: requestBody.reference,
          currency: 'GHS',
        },
      }),
    };
  };

  try {
    const result = await paystackInit({
      email: 'customer@example.com',
      amountGHS: 5.11,
      reference: 'AMG-test-reference',
      callback_url: 'https://example.com/wallet.html',
    });

    assert.equal(requestBody.amount, 511);
    assert.equal(result.authorization_url, 'https://checkout.paystack.com/example');
    assert.equal(result.currency, 'GHS');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = previousSecret;
  }
});

test('Paystack initialization still rejects amounts with more than two decimal places', async () => {
  await assert.rejects(
    paystackInit({
      email: 'customer@example.com',
      amountGHS: 5.111,
      reference: 'AMG-invalid-amount',
      callback_url: 'https://example.com/wallet.html',
    }),
    /Amount must have at most 2 decimal places/
  );
});
