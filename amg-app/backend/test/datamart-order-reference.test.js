import test from 'node:test';
import assert from 'node:assert/strict';
import { getDataMartOrderReference } from '../lib/datamart-order-reference.js';

test('extracts the DataMart order number from a nested response', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: { order: { orderNumber: 'DM-ORDER-84721' } },
  }, 'AMG-customer-ref'), 'DM-ORDER-84721');
});

test('ignores an echoed AMG ref and selects a distinct DataMart reference', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: { ref: 'AMG-customer-ref', provider_reference: 'DM-ORDER-84722' },
  }, 'AMG-customer-ref'), 'DM-ORDER-84722');
});

test('never treats an echoed AMG ref as a DataMart order reference', () => {
  assert.equal(getDataMartOrderReference({
    status: 'success',
    data: { ref: 'AMG-customer-ref' },
  }, 'AMG-customer-ref'), null);
});

test('supports stringified responses and numeric order IDs', () => {
  assert.equal(getDataMartOrderReference('{"data":{"order_id":84521}}', 'AMG-customer-ref'), '84521');
});
