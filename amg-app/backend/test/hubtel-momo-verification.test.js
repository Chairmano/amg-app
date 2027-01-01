import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyGhanaMomoRecipient } from '../lib/hubtel-momo-verification.js';

const originalFetch = globalThis.fetch;
const originalEnv = {
  HUBTEL_COLLECTION_ACCOUNT_NUMBER: process.env.HUBTEL_COLLECTION_ACCOUNT_NUMBER,
  HUBTEL_API_ID: process.env.HUBTEL_API_ID,
  HUBTEL_API_KEY: process.env.HUBTEL_API_KEY,
};

function configure() {
  process.env.HUBTEL_COLLECTION_ACCOUNT_NUMBER = '123456';
  process.env.HUBTEL_API_ID = 'test-id';
  process.env.HUBTEL_API_KEY = 'test-key';
}

function response(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('detects the wallet network by live registration, not the number prefix', async () => {
  configure();
  globalThis.fetch = async url => {
    const channel = new URL(url).searchParams.get('channel');
    if (channel === 'vodafone-gh') return response(200, {
      responseCode: '0000',
      data: { isRegistered: true, name: 'AMA MENSAH', status: 'active' },
    });
    return response(404, { responseCode: '3000' });
  };

  const result = await verifyGhanaMomoRecipient('0241234567');
  assert.equal(result.network, 'TELECEL');
  assert.equal(result.recipientName, 'AMA MENSAH');
  assert.equal(result.phone, '0241234567');
});

test('rejects ambiguous multiple network matches', async () => {
  configure();
  globalThis.fetch = async () => response(200, {
    responseCode: '0000',
    data: { isRegistered: true, name: 'TEST CUSTOMER', status: 'active' },
  });
  await assert.rejects(
    verifyGhanaMomoRecipient('0241234567'),
    error => error.code === 'MOMO_AMBIGUOUS'
  );
});

test('rejects numbers with no registered MoMo wallet', async () => {
  configure();
  globalThis.fetch = async () => response(404, { responseCode: '3000' });
  await assert.rejects(
    verifyGhanaMomoRecipient('0241234567'),
    error => error.code === 'MOMO_NOT_FOUND'
  );
});

test('fails closed when Hubtel credentials are missing', async () => {
  delete process.env.HUBTEL_COLLECTION_ACCOUNT_NUMBER;
  delete process.env.HUBTEL_API_ID;
  delete process.env.HUBTEL_API_KEY;
  await assert.rejects(
    verifyGhanaMomoRecipient('0241234567'),
    error => error.code === 'HUBTEL_NOT_CONFIGURED' && error.status === 503
  );
});

test('rejects malformed Ghana phone numbers', async () => {
  configure();
  await assert.rejects(
    verifyGhanaMomoRecipient('12345'),
    error => error.status === 400
  );
});
