import test from 'node:test';
import assert from 'node:assert/strict';
import { getDataMartOrderReference } from '../lib/datamart-order-reference.js';

test('uses the DataMart reference returned for an order', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: {
      orderId: '60f1e5b3e6b39812345678',
      reference: 'AMG-DM-provider-ref-84721',
    },
  }, 'AMG-BUY-customer-ref', 'AMG-DM-provider-ref-84721'), 'AMG-DM-provider-ref-84721');
});

test('recognizes DataMart orderReference fields when supplied', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: { orderReference: 'DM-REFERENCE-84724' },
  }, 'AMG-BUY-customer-ref', 'AMG-BUY-PROVIDER-fallback'), 'DM-REFERENCE-84724');
});

test('uses a distinct provider reference returned in nested API data', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: {
      apiResponse: {
        data: { provider_reference: 'DM-ORDER-84722' },
      },
    },
  }, 'AMG-BUY-customer-ref', 'AMG-DM-fallback'), 'DM-ORDER-84722');
});

test('never treats the customer-facing AMG reference as the provider reference', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: { reference: 'AMG-BUY-customer-ref' },
  }, 'AMG-BUY-customer-ref'), null);
});

test('uses the pre-persisted provider reference if DataMart omits reference fields', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: {
      orderId: '60f1e5b3e6b39812345678',
      orderStatus: 'pending',
    },
  }, 'AMG-BUY-customer-ref', 'AMG-DM-stable-lookup-key'), 'AMG-DM-stable-lookup-key');
});

test('does not substitute DataMart orderId for the status lookup reference', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: { orderId: '60f1e5b3e6b39812345678' },
  }, 'AMG-BUY-customer-ref'), null);
});

test('supports stringified provider responses', () => {
  assert.equal(getDataMartOrderReference(
    '{"data":{"reference":"DM-REF-84723"}}',
    'AMG-BUY-customer-ref',
    'AMG-DM-fallback'
  ), 'DM-REF-84723');
});
