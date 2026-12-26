// Shared, side-effect-free checks for payment and purchase state transitions.

export function getQuickPurchaseTransactionStatus(paymentRow = {}) {
  const orderStatus = String(paymentRow.status || '').trim().toLowerCase();
  const deliveryStatus = String(paymentRow.delivery_status || '').trim().toLowerCase();

  if (
    orderStatus === 'delivered' ||
    orderStatus === 'done' ||
    deliveryStatus === 'delivered'
  ) {
    return 'success';
  }

  if (
    orderStatus === 'delivery_failed' ||
    ['failed', 'delivery_failed', 'cancelled'].includes(deliveryStatus)
  ) {
    return 'delivery_failed';
  }

  return 'pending';
}

// A completed wallet credit can have a stale payment flag. After exact
// Paystack verification, repair only the payment record; never credit twice.
export function shouldRepairCreditedWalletTopup(paymentRow = {}) {
  return String(paymentRow.status || '').trim().toLowerCase() === 'done' &&
    String(paymentRow.payment_status || '').trim().toLowerCase() !== 'paid';
}

// Returns null only when the Paystack transfer identity matches the withdrawal.
// Amounts are compared in pesewas to avoid floating-point currency comparisons.
export function validatePaystackPayoutIdentity(verified = {}, withdrawal = {}) {
  const expectedReference = String(withdrawal.payout_reference || '');
  const actualReference = String(verified.reference || '');

  if (!expectedReference || actualReference !== expectedReference) {
    return 'Paystack payout reference does not match the saved withdrawal reference.';
  }

  const currency = String(verified.currency || '').trim().toUpperCase();
  if (currency !== 'GHS') {
    return 'Paystack payout currency is not GHS.';
  }

  const amountGHS = Number(verified.amountGHS);
  const withdrawalGHS = Math.abs(Number(withdrawal.amount));

  if (
    !Number.isFinite(amountGHS) ||
    !Number.isFinite(withdrawalGHS) ||
    amountGHS <= 0 ||
    withdrawalGHS <= 0
  ) {
    return 'Paystack payout amount or withdrawal amount is invalid.';
  }

  const actualPesewasRaw = amountGHS * 100;
  const expectedPesewasRaw = withdrawalGHS * 100;
  const actualPesewas = Math.round(actualPesewasRaw);
  const expectedPesewas = Math.round(expectedPesewasRaw);

  if (
    !Number.isSafeInteger(actualPesewas) ||
    !Number.isSafeInteger(expectedPesewas) ||
    Math.abs(actualPesewasRaw - actualPesewas) > 1e-7 ||
    Math.abs(expectedPesewasRaw - expectedPesewas) > 1e-7 ||
    actualPesewas !== expectedPesewas
  ) {
    return 'Paystack payout amount does not match the saved withdrawal principal.';
  }

  return null;
}

const WALLET_DATA_NETWORKS = Object.freeze({
  MTN: 'YELLO',
  YELLO: 'YELLO',
  TELECEL: 'TELECEL',
  AT: 'AT_PREMIUM',
  AT_PREMIUM: 'AT_PREMIUM',
});

// Accept both legacy service=MTN and service=data with an explicit network.
export function resolveWalletDataNetwork({ service, tab, network } = {}) {
  const selected = String(service || tab || '').trim().toUpperCase();
  const selectedNetwork = String(network || '').trim().toUpperCase();

  if (Object.hasOwn(WALLET_DATA_NETWORKS, selected)) {
    return WALLET_DATA_NETWORKS[selected];
  }
  if (['DATA', 'DATA_BUNDLE'].includes(selected) && Object.hasOwn(WALLET_DATA_NETWORKS, selectedNetwork)) {
    return WALLET_DATA_NETWORKS[selectedNetwork];
  }
  if (!selected && Object.hasOwn(WALLET_DATA_NETWORKS, selectedNetwork)) {
    return WALLET_DATA_NETWORKS[selectedNetwork];
  }
  return null;
}
