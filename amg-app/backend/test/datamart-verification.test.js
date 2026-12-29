import test from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluateMtnVerification,
  normalizeMtnPhone,
  verifyMtnDataOrder,
} from '../lib/datamart-verification.js';

test('normalizes Ghana MTN phone numbers to local ten-digit format', () => {
  assert.equal(normalizeMtnPhone('0551234567'), '0551234567');
  assert.equal(normalizeMtnPhone('233244100459'), '0244100459');
  assert.equal(normalizeMtnPhone('+233244100459'), '0244100459');
  assert.equal(normalizeMtnPhone('244100459'), '0244100459');
});

test('rejects invalid phone numbers', () => {
  assert.equal(normalizeMtnPhone('055123456'), null);
  assert.equal(normalizeMtnPhone('abc'), null);
  assert.equal(normalizeMtnPhone('05512345678'), null);
});

test('a serviceable MTN line can buy any bundle size', () => {
  const result = evaluateMtnVerification({
    network: 'MTN',
    servable: true,
    recommendation: 'sell_any',
    cached: false,
  }, 15);

  assert.equal(result.servable, true);
  assert.equal(result.activationRequired, false);
  assert.equal(result.notice, null);
});

test('a new or frozen line may purchase 1GB with an activation warning', () => {
  const result = evaluateMtnVerification({
    network: 'MTN',
    servable: false,
    recommendation: 'activate_first',
    cached: false,
  }, 1);

  assert.equal(result.servable, false);
  assert.equal(result.activationRequired, false);
  assert.match(result.notice, /recommend starting with at least 1GB/i);
  assert.match(result.notice, /larger bundle now/i);
});

test('a new or frozen line may also purchase a larger bundle with a warning', () => {
  const result = evaluateMtnVerification({
    network: 'MTN',
    servable: false,
    recommendation: 'activate_first',
    cached: false,
  }, 10);

  assert.equal(result.servable, false);
  assert.equal(result.activationRequired, false);
  assert.match(result.notice, /larger bundle now/i);
});

test('an unserviceable number with another recommendation is blocked', () => {
  assert.throws(
    () => evaluateMtnVerification({
      network: 'MTN',
      servable: false,
      recommendation: 'do_not_sell',
      message: 'Number is not allowed.',
    }, 1),
    error => error.code === 'MTN_NUMBER_NOT_SERVABLE' && /not allowed/.test(error.message)
  );
});

test('verification fails closed when the provider omits the servable result', () => {
  assert.throws(
    () => evaluateMtnVerification({ network: 'MTN' }, 1),
    error => error.code === 'INVALID_VERIFY_RESPONSE'
  );
});

test('verification fails closed if the provider reports another network', () => {
  assert.throws(
    () => evaluateMtnVerification({
      network: 'TELECEL',
      servable: true,
      recommendation: 'sell_any',
    }, 1),
    error => error.code === 'UNEXPECTED_VERIFY_NETWORK'
  );
});

function mockProvider(t, handler) {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.DATAMART_API_KEY;
  const originalSecret = process.env.DATAMART_API_SECRET;
  process.env.DATAMART_API_KEY = 'test-key';
  process.env.DATAMART_API_SECRET = 'test-secret';
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.DATAMART_API_KEY;
    else process.env.DATAMART_API_KEY = originalKey;
    if (originalSecret === undefined) delete process.env.DATAMART_API_SECRET;
    else process.env.DATAMART_API_SECRET = originalSecret;
  });
}

function providerResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

test('a 429 response honours retryAfter without retrying or blocking the purchase', async t => {
  let calls = 0;
  mockProvider(t, async (url, options) => {
    calls += 1;
    assert.match(String(url), /\/api\/developer\/verify-number$/);
    assert.equal(options.method, 'POST');
    assert.equal(JSON.parse(options.body).phoneNumber, '0244100459');
    assert.equal(options.headers['X-API-Key'], 'test-key');
    assert.equal(options.headers['X-API-Secret'], 'test-secret');
    return providerResponse({
      status: 'error',
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfter: 37,
    }, 429);
  });

  const result = await verifyMtnDataOrder({
    phone: '+233244100459',
    capacity: 15,
  });
  assert.equal(calls, 1);
  assert.equal(result.recommendation, 'verification_rate_limited');
  assert.equal(result.retryAfter, 37);
  assert.equal(result.verificationUnavailable, true);
  assert.match(result.notice, /continue with your purchase/i);
});

test('a provider timeout returns an advisory warning rather than blocking checkout', async t => {
  mockProvider(t, async () => { throw new Error('network timeout'); });
  const result = await verifyMtnDataOrder({
    phone: '0244100459',
    capacity: 10,
  });
  assert.equal(result.verificationUnavailable, true);
  assert.match(result.notice, /continue with your purchase/i);
});

test('a new beneficiary response permits a larger bundle and keeps activation advisory', async t => {
  mockProvider(t, async () => providerResponse({
    status: 'success',
    data: {
      network: 'MTN',
      servable: false,
      recommendation: 'activate_first',
    },
  }));
  const result = await verifyMtnDataOrder({
    phone: '0244100459',
    capacity: 50,
  });
  assert.equal(result.activationRequired, false);
  assert.match(result.notice, /larger bundle now/i);
});
