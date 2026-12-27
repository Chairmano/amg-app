// Paystack Ghana transaction-fee recovery.
// Paystack's published local and international Ghana rates are currently 1.95%.
// Keep this rate configurable because Paystack can change account pricing.
const DEFAULT_GHANA_PAYSTACK_FEE_RATE = 0.0195;

export function getPaystackFeeRate() {
  const configured = Number(
    process.env.PAYSTACK_GH_FEE_RATE ?? DEFAULT_GHANA_PAYSTACK_FEE_RATE
  );

  if (!Number.isFinite(configured) || configured < 0 || configured >= 1) {
    throw new Error('PAYSTACK_GH_FEE_RATE must be a decimal between 0 and 1.');
  }

  return configured;
}

function toPesewas(value) {
  const amount = Number(value);

  const rawPesewas = amount * 100;
  const roundedPesewas = Math.round(rawPesewas);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    Math.abs(rawPesewas - roundedPesewas) >= 0.000001
  ) {
    throw new Error('Enter a valid amount with no more than 2 decimal places.');
  }

  return roundedPesewas;
}

function fromPesewas(value) {
  return Number((value / 100).toFixed(2));
}

/**
 * Calculates the minimum Paystack checkout total whose estimated processing
 * fee leaves AMG with at least the original product/deposit amount.
 *
 * All arithmetic is in pesewas. We correct the initial percentage estimate
 * in both directions so rounding at the pesewa boundary cannot undercharge
 * or unnecessarily overcharge the customer.
 */
export function quotePaystackFee(principalAmount) {
  const principalPesewas = toPesewas(principalAmount);
  const feeRate = getPaystackFeeRate();

  let paymentTotalPesewas = Math.ceil(
    principalPesewas / (1 - feeRate)
  );

  while (
    paymentTotalPesewas -
      Math.round(paymentTotalPesewas * feeRate) <
    principalPesewas
  ) {
    paymentTotalPesewas += 1;
  }

  while (
    paymentTotalPesewas > principalPesewas &&
    paymentTotalPesewas - 1 -
      Math.round((paymentTotalPesewas - 1) * feeRate) >=
      principalPesewas
  ) {
    paymentTotalPesewas -= 1;
  }

  const feePesewas = paymentTotalPesewas - principalPesewas;
  const estimatedProcessorFeePesewas = Math.round(
    paymentTotalPesewas * feeRate
  );

  if (feePesewas !== estimatedProcessorFeePesewas) {
    throw new Error('Could not safely calculate the Paystack fee.');
  }

  return {
    principalAmount: fromPesewas(principalPesewas),
    paymentTotal: fromPesewas(paymentTotalPesewas),
    paystackFee: fromPesewas(feePesewas),
    feeRate,
    feeRatePercent: Number((feeRate * 100).toFixed(4)),
    currency: 'GHS',
  };
}

export function matchesPaystackQuote(expectedTotal, quote) {
  const expectedPesewasRaw = Number(expectedTotal) * 100;
  const quotePesewasRaw = Number(quote?.paymentTotal) * 100;

  if (
    !Number.isFinite(expectedPesewasRaw) ||
    !Number.isFinite(quotePesewasRaw)
  ) {
    return false;
  }

  const expectedPesewas = Math.round(expectedPesewasRaw);
  const quotePesewas = Math.round(quotePesewasRaw);

  return (
    Math.abs(expectedPesewasRaw - expectedPesewas) < 0.000001 &&
    Math.abs(quotePesewasRaw - quotePesewas) < 0.000001 &&
    expectedPesewas === quotePesewas
  );
}
