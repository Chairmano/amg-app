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

/**
 * Extract only a DataMart-generated order reference.
 * DataMart can echo the AMG correlation reference in a generic ref field;
 * that value is rejected because it cannot be used for MTN status lookups.
 */
export function getDataMartOrderReference(response, amgReference = null) {
  const root = asObject(response);
  const data = asObject(root.data);
  const order = asObject(root.order);
  const nestedOrder = asObject(data.order);
  const amgRef = String(amgReference || '').trim().toLowerCase();

  const candidates = [
    data.orderReference, data.order_reference,
    data.providerOrderReference, data.provider_order_reference,
    data.providerReference, data.provider_reference,
    data.transactionReference, data.transaction_reference,
    data.orderId, data.order_id, data.orderNumber, data.order_number,
    nestedOrder.orderReference, nestedOrder.order_reference,
    nestedOrder.providerOrderReference, nestedOrder.provider_order_reference,
    nestedOrder.providerReference, nestedOrder.provider_reference,
    nestedOrder.orderId, nestedOrder.order_id, nestedOrder.orderNumber, nestedOrder.order_number,
    nestedOrder.reference, nestedOrder.ref,
    order.orderReference, order.order_reference,
    order.providerOrderReference, order.provider_order_reference,
    order.providerReference, order.provider_reference,
    order.orderId, order.order_id, order.orderNumber, order.order_number,
    order.reference, order.ref,
    root.orderReference, root.order_reference,
    root.providerOrderReference, root.provider_order_reference,
    root.providerReference, root.provider_reference,
    root.transactionReference, root.transaction_reference,
    root.orderId, root.order_id, root.orderNumber, root.order_number,
    data.reference, data.ref, root.reference, root.ref,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string' && !(typeof candidate === 'number' && Number.isFinite(candidate))) continue;
    const value = String(candidate).trim();
    if (!value || value.length > 200 || value.toLowerCase() === amgRef) continue;
    return value;
  }

  return null;
}
