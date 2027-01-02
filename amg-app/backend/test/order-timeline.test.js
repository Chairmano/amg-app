import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderTimeline } from '../lib/order-timeline.js';
test('deliveredAt uses actual delivery time, not purchase creation', () => {
 const purchaseAt='2027-01-02T08:00:00.000Z',processingAt='2027-01-02T08:00:02.000Z',deliveredAt='2027-01-02T08:01:18.000Z';
 assert.deepEqual(buildOrderTimeline({created_at:purchaseAt,processing_at:processingAt,delivered_at:deliveredAt}),{receivedAt:purchaseAt,processingAt,deliveredAt,lastUpdatedAt:deliveredAt});
});
test('legacy delivered purchases without recorded delivery timestamp stay unknown', () => {
 const purchaseAt='2026-12-20T08:00:00.000Z',timeline=buildOrderTimeline({created_at:purchaseAt});
 assert.equal(timeline.receivedAt,purchaseAt);assert.equal(timeline.deliveredAt,null);assert.equal(timeline.lastUpdatedAt,purchaseAt);
});
