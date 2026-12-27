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

  // Paystack's official Ghana fee pass-through guidance recommends:
  // Final Amount = (Price / (1 - Decimal Fee)) + GHS 0.01.
  // The additional pesewa allows for the fee also applying to the added amount.
  // Round upward to whole pesewas so AMG never under-recovers due to rounding.
  let paymentTotalPesewas = feeRate === 0
    ? principalPesewas
    : Math.round(
        principalPesewas / (1 - feeRate) + 1 + 1e-9
      );

  let estimatedProcessorFeePesewas = Math.round(
    paymentTotalPesewas * feeRate
  );

  // Protect the principal if final pesewa rounding lands just below it.
  while (
    paymentTotalPesewas - estimatedProcessorFeePesewas <
    principalPesewas
  ) {
    paymentTotalPesewas += 1;
    estimatedProcessorFeePesewas = Math.round(
      paymentTotalPesewas * feeRate
    );
  }

  const feeRecoveryPesewas = paymentTotalPesewas - principalPesewas;
  const roundingAdjustmentPesewas =
    feeRecoveryPesewas - estimatedProcessorFeePesewas;

  if (
    estimatedProcessorFeePesewas < 0 ||
    roundingAdjustmentPesewas < 0
  ) {
    throw new Error('Could not safely calculate the Paystack fee.');
  }

  return {
    principalAmount: fromPesewas(principalPesewas),
    paymentTotal: fromPesewas(paymentTotalPesewas),
    paystackFee: fromPesewas(estimatedProcessorFeePesewas),
    feeAdjustment: fromPesewas(roundingAdjustmentPesewas),
    feeRecovery: fromPesewas(feeRecoveryPesewas),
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
