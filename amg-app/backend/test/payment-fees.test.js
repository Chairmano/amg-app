import test from 'node:test';
import assert from 'node:assert/strict';
import {
  quotePaystackFee,
  matchesPaystackQuote,
} from '../lib/payment-fees.js';

test('uses Paystack Ghana rate and official rounding guidance by default', () => {
  const previous = process.env.PAYSTACK_GH_FEE_RATE;
  delete process.env.PAYSTACK_GH_FEE_RATE;

  try {
    const quote = quotePaystackFee(5.50);
    assert.equal(quote.principalAmount, 5.50);
    assert.equal(quote.paymentTotal, 5.62);
    assert.equal(quote.paystackFee, 0.11);
    assert.equal(quote.feeAdjustment, 0.01);
    assert.equal(quote.feeRecovery, 0.12);
    assert.equal(quote.feeRatePercent, 1.95);
  } finally {
    if (previous === undefined) delete process.env.PAYSTACK_GH_FEE_RATE;
    else process.env.PAYSTACK_GH_FEE_RATE = previous;
  }
});

test('separates estimated processor charge from rounding allowance', () => {
  const cases = [
    [1.01, 1.04, 0.02, 0.01, 0.03],
    [20.00, 20.41, 0.40, 0.01, 0.41],
    [100.00, 102.00, 1.99, 0.01, 2.00],
    [2.26, 2.31, 0.05, 0.00, 0.05],
  ];

  for (const [principal, total, fee, adjustment, recovery] of cases) {
    const quote = quotePaystackFee(principal);
    assert.equal(quote.principalAmount, principal);
    assert.equal(quote.paymentTotal, total);
    assert.equal(quote.paystackFee, fee);
    assert.equal(quote.feeAdjustment, adjustment);
    assert.equal(quote.feeRecovery, recovery);
  }
});

test('Paystack guidance gross-up protects the principal throughout normal deposit range', () => {
  const rate = 0.0195;

  for (let principalPesewas = 100; principalPesewas <= 100000; principalPesewas += 1) {
    const quote = quotePaystackFee(principalPesewas / 100);
    const totalPesewas = Math.round(quote.paymentTotal * 100);
    const feePesewas = Math.round(totalPesewas * rate);
    const netPesewas = totalPesewas - feePesewas;
    const recoveryPesewas = totalPesewas - principalPesewas;
    const adjustmentPesewas = recoveryPesewas - feePesewas;

    assert.ok(netPesewas >= principalPesewas);
    assert.ok(adjustmentPesewas >= 0);
    assert.equal(recoveryPesewas, feePesewas + adjustmentPesewas);
  }
});

test('matches the server-generated quote and rejects a stale total', () => {
  const quote = quotePaystackFee(5.50);
  assert.equal(matchesPaystackQuote(5.62, quote), true);
  assert.equal(matchesPaystackQuote(5.61, quote), false);
  assert.equal(matchesPaystackQuote('not-a-number', quote), false);
});
