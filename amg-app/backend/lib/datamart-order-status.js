// Normalize DataMart order-status responses without confusing request acceptance
// (root status: "success") with delivery completion (data.orderStatus).
const KNOWN_ORDER_STATUSES = new Set([
  'pending',
  'waiting',
  'processing',
  'in_progress',
  'in-progress',
  'queued',
  'accepted',
  'submitted',
  'completed',
  'complete',
  'success',
  'successful',
  'delivered',
  'failed',
  'failure',
  'rejected',
  'cancelled',
  'canceled',
  'refunded',
  'expired',
]);

function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {}
  }
  return {};
}

export function extractDataMartOrderStatus(body) {
  const root = asObject(body);
  const data = asObject(root.data);
  const order = asObject(data.order);
  const rootOrder = asObject(root.order);
  const apiResponse = asObject(data.apiResponse);
  const nestedApiResponse = asObject(order.apiResponse);

  const candidates = [
    data.orderStatus,
    data.order_status,
    order.orderStatus,
    order.order_status,
    order.status,
    apiResponse.orderStatus,
    apiResponse.order_status,
    apiResponse.status,
    nestedApiResponse.orderStatus,
    nestedApiResponse.order_status,
    nestedApiResponse.status,
    root.orderStatus,
    root.order_status,
    rootOrder.orderStatus,
    rootOrder.order_status,
    rootOrder.status,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const status = candidate.trim().toLowerCase();
    if (KNOWN_ORDER_STATUSES.has(status)) return status;
  }

  return null;
}

export function isDataMartOrderComplete(status) {
  return ['completed', 'complete', 'success', 'successful', 'delivered']
    .includes(String(status || '').trim().toLowerCase());
}

export function isDataMartOrderFailed(status) {
  return ['failed', 'failure', 'rejected', 'cancelled', 'canceled', 'refunded', 'expired']
    .includes(String(status || '').trim().toLowerCase());
}

export function dataMartOrderStatusPath(reference) {
  return `/api/developer/order-status/${encodeURIComponent(String(reference || '').trim())}`;
}
