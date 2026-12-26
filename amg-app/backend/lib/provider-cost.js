function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function numericValue(objects, keys) {
  for (const object of objects) {
    for (const key of keys) {
      const value = object?.[key];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && value.trim() && /^-?\\d+(?:\\.\\d+)?$/.test(value.trim())) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
  }
  return null;
}

function money(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

// A provider price alone is not proof of a cash debit. We only mark actual
// spend confirmed when the provider's before/after balance delta agrees with
// its reported price (when both are present).
export function extractActualProviderCost(providerResult) {
  const root = asObject(providerResult);
  const data = asObject(root.data);
  const nestedOrder = asObject(data.order);
  const objects = [data, nestedOrder, root];
  const before = numericValue(objects, ['balanceBefore', 'balance_before']);
  const after = numericValue(objects, ['balanceAfter', 'balance_after']);
  const reportedPrice = numericValue(objects, ['price', 'chargedAmount', 'charged_amount']);

  if (before !== null && after !== null) {
    const delta = money(before - after);
    const reported = reportedPrice === null ? null : money(reportedPrice);
    if (delta < 0 || (reported !== null && Math.abs(delta - reported) > 0.01)) {
      return {
        status: 'mismatch',
        actualProviderCost: null,
        reportedPrice: reported,
        balanceBefore: money(before),
        balanceAfter: money(after),
        balanceDelta: delta,
        source: 'datamart_balance_delta',
      };
    }
    return {
      status: 'confirmed',
      actualProviderCost: delta,
      reportedPrice: reported,
      balanceBefore: money(before),
      balanceAfter: money(after),
      balanceDelta: delta,
      source: 'datamart_balance_delta',
    };
  }

  if (reportedPrice !== null && reportedPrice >= 0) {
    return {
      status: 'reported_only',
      actualProviderCost: null,
      reportedPrice: money(reportedPrice),
      balanceBefore: null,
      balanceAfter: null,
      balanceDelta: null,
      source: 'provider_reported_price',
    };
  }

  return {
    status: 'unavailable',
    actualProviderCost: null,
    reportedPrice: null,
    balanceBefore: null,
    balanceAfter: null,
    balanceDelta: null,
    source: null,
  };
}
