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

function numberFrom(objects, keys) {
  for (const object of objects) {
    for (const key of keys) {
      const value = object?.[key];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && value.trim() !== '' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
        const number = Number(value);
        if (Number.isFinite(number)) return number;
      }
    }
  }
  return null;
}

function money(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Extracts provider-cost evidence without confusing an advertised price with
 * cash actually debited. A confirmed amount requires a balance delta; when a
 * provider price is also supplied it must agree with that delta to one pesewa.
 */
export function extractActualProviderCost(providerResult) {
  const root = asObject(providerResult);
  const data = asObject(root.data);
  const order = asObject(data.order);
  const objects = [data, order, root];

  const balanceBefore = numberFrom(objects, ['balanceBefore', 'balance_before']);
  const balanceAfter = numberFrom(objects, ['balanceAfter', 'balance_after']);
  const reportedPrice = numberFrom(objects, ['price', 'chargedAmount', 'charged_amount', 'amount']);

  if (balanceBefore !== null && balanceAfter !== null) {
    const delta = money(balanceBefore - balanceAfter);
    if (delta < 0) {
      return {
        actualProviderCost: null,
        reportedPrice: reportedPrice === null ? null : money(reportedPrice),
        status: 'mismatch',
        source: 'balance_delta',
        balanceBefore: money(balanceBefore),
        balanceAfter: money(balanceAfter),
        balanceDelta: delta,
        reason: 'Provider balance increased during purchase; debit cannot be established.',
      };
    }

    if (reportedPrice !== null && Math.abs(delta - money(reportedPrice)) > 0.01) {
      return {
        actualProviderCost: null,
        reportedPrice: money(reportedPrice),
        status: 'mismatch',
        source: 'balance_delta_and_reported_price',
        balanceBefore: money(balanceBefore),
        balanceAfter: money(balanceAfter),
        balanceDelta: delta,
        reason: 'Provider-reported price does not match the observed balance movement.',
      };
    }

    return {
      actualProviderCost: delta,
      reportedPrice: reportedPrice === null ? null : money(reportedPrice),
      status: 'confirmed',
      source: 'balance_delta',
      balanceBefore: money(balanceBefore),
      balanceAfter: money(balanceAfter),
      balanceDelta: delta,
      reason: null,
    };
  }

  if (reportedPrice !== null && reportedPrice >= 0) {
    return {
      actualProviderCost: null,
      reportedPrice: money(reportedPrice),
      status: 'reported_only',
      source: 'provider_reported_price',
      balanceBefore: null,
      balanceAfter: null,
      balanceDelta: null,
      reason: 'Provider supplied a price but no before/after balance evidence.',
    };
  }

  return {
    actualProviderCost: null,
    reportedPrice: null,
    status: 'unavailable',
    source: null,
    balanceBefore: null,
    balanceAfter: null,
    balanceDelta: null,
    reason: 'The provider response did not contain verifiable charge evidence.',
  };
}
