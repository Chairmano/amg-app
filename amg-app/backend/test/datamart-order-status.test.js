import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDataMartOrderStatus,
  isDataMartOrderComplete,
  isDataMartOrderFailed,
  dataMartOrderStatusPath,
} from '../lib/datamart-order-status.js';

test('provider acceptance is not mistaken for completed delivery', () => {
  const response = {
    status: 'success',
    message: 'Order placed successfully.',
    data: {
      orderStatus: 'pending',
      orderReference: 'AMG-BUY-example',
      apiResponse: {
        status: 'pending',
        message: 'Order stored for manual processing',
      },
    },
  };
  assert.equal(extractDataMartOrderStatus(response), 'pending');
  assert.equal(isDataMartOrderComplete(extractDataMartOrderStatus(response)), false);
});

test('extracts a completed status from provider order data', () => {
  assert.equal(
    extractDataMartOrderStatus({ status: 'success', data: { orderStatus: 'completed' } }),
    'completed'
  );
  assert.equal(isDataMartOrderComplete('completed'), true);
  assert.equal(isDataMartOrderComplete('delivered'), true);
});

test('extracts supported in-progress states', () => {
  assert.equal(
    extractDataMartOrderStatus({ data: { apiResponse: { status: 'waiting' } } }),
    'waiting'
  );
  assert.equal(isDataMartOrderComplete('processing'), false);
  assert.equal(isDataMartOrderFailed('processing'), false);
});

test('recognizes final provider failures and cancellation', () => {
  for (const status of ['failed', 'rejected', 'cancelled', 'canceled', 'refunded', 'expired']) {
    assert.equal(isDataMartOrderFailed(status), true, status);
  }
});

test('ignores the top-level API request success when no order status is present', () => {
  assert.equal(extractDataMartOrderStatus({ status: 'success', data: { purchaseId: '123' } }), null);
});

test('builds the documented status endpoint using the AMG order reference', () => {
  assert.equal(
    dataMartOrderStatusPath('AMG-BUY-test/1'),
    '/api/developer/order-status/AMG-BUY-test%2F1'
  );
});
