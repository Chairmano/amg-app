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
 * Resolve the reference accepted by DataMart's order-status endpoint.
 *
 * DataMart's API accepts the custom `ref` sent with the purchase request and
 * returns that value as `data.reference`. Its `orderId` is a separate display
 * identifier and is not substituted for the documented status lookup key.
 *
 * The customer-facing AMG reference is deliberately rejected. A caller may
 * provide a separately generated DataMart reference as the fallback because
 * it is persisted and sent to DataMart before the purchase request is made.
 */
export function getDataMartOrderReference(response, amgReference = null, fallbackReference = null) {
  const root = asObject(response);
  const data = asObject(root.data);
  const order = asObject(root.order);
  const nestedOrder = asObject(data.order);
  const apiResponse = asObject(data.apiResponse);
  const apiResponseData = asObject(apiResponse.data);
  const nestedApiResponse = asObject(order.apiResponse);
  const amgRef = String(amgReference || '').trim().toLowerCase();

  const candidates = [
    data.reference, data.ref,
    data.orderReference, data.order_reference,
    data.providerOrderReference, data.provider_order_reference,
    data.providerReference, data.provider_reference,
    nestedOrder.reference, nestedOrder.ref,
    nestedOrder.orderReference, nestedOrder.order_reference,
    nestedOrder.providerOrderReference, nestedOrder.provider_order_reference,
    nestedOrder.providerReference, nestedOrder.provider_reference,
    order.reference, order.ref,
    order.orderReference, order.order_reference,
    order.providerOrderReference, order.provider_order_reference,
    order.providerReference, order.provider_reference,
    apiResponse.providerOrderReference, apiResponse.provider_order_reference,
    apiResponse.providerReference, apiResponse.provider_reference,
    apiResponseData.providerOrderReference, apiResponseData.provider_order_reference,
    apiResponseData.providerReference, apiResponseData.provider_reference,
    nestedApiResponse.providerOrderReference, nestedApiResponse.provider_order_reference,
    nestedApiResponse.providerReference, nestedApiResponse.provider_reference,
    apiResponse.reference, apiResponse.ref,
    apiResponse.orderReference, apiResponse.order_reference,
    apiResponseData.reference, apiResponseData.ref,
    apiResponseData.order?.reference, apiResponseData.order?.ref,
    apiResponse.order?.reference, apiResponse.order?.ref,
    data.reference, data.ref,
    root.reference, root.ref,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string' && !(typeof candidate === 'number' && Number.isFinite(candidate))) continue;
    const value = String(candidate).trim();
    if (!value || value.length > 200 || value.toLowerCase() === amgRef) continue;
    return value;
  }

  const fallback = String(fallbackReference || '').trim();
  if (fallback && fallback.length <= 200 && fallback.toLowerCase() !== amgRef) {
    return fallback;
  }

  return null;
}
