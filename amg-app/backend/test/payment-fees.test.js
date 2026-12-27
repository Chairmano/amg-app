import test from 'node:test';
import assert from 'node:assert/strict';
import {
  quotePaystackFee,
  matchesPaystackQuote,
} from '../lib/payment-fees.js';

test('uses the published Ghana Paystack rate by default', () => {
  const previous = process.env.PAYSTACK_GH_FEE_RATE;
  delete process.env.PAYSTACK_GH_FEE_RATE;

  try {
    const quote = quotePaystackFee(5.50);
    assert.equal(quote.principalAmount, 5.50);
    assert.equal(quote.paymentTotal, 5.61);
    assert.equal(quote.paystackFee, 0.11);
    assert.equal(quote.feeRatePercent, 1.95);
  } finally {
    if (previous === undefined) delete process.env.PAYSTACK_GH_FEE_RATE;
    else process.env.PAYSTACK_GH_FEE_RATE = previous;
  }
});

test('grosses up larger amounts without changing the principal', () => {
  const cases = [
    [1.01, 1.03, 0.02],
    [20.00, 20.40, 0.40],
    [100.00, 101.99, 1.99],
  ];

  for (const [principal, total, fee] of cases) {
    const quote = quotePaystackFee(principal);
    assert.equal(quote.principalAmount, principal);
    assert.equal(quote.paymentTotal, total);
    assert.equal(quote.paystackFee, fee);
  }
});

test('gross-up is minimal and covers the principal throughout normal deposit range', () => {
  const rate = 0.0195;

  for (let principalPesewas = 100; principalPesewas <= 100000; principalPesewas += 1) {
    const quote = quotePaystackFee(principalPesewas / 100);
    const totalPesewas = Math.round(quote.paymentTotal * 100);
    const feePesewas = Math.round(totalPesewas * rate);
    const netPesewas = totalPesewas - feePesewas;
    const previousNetPesewas =
      totalPesewas - 1 - Math.round((totalPesewas - 1) * rate);

    assert.ok(netPesewas >= principalPesewas);
    assert.ok(previousNetPesewas < principalPesewas);
    assert.equal(totalPesewas - principalPesewas, feePesewas);
  }
});

test('matches the server-generated quote and rejects a stale total', () => {
  const quote = quotePaystackFee(5.50);
  assert.equal(matchesPaystackQuote(5.61, quote), true);
  assert.equal(matchesPaystackQuote(5.60, quote), false);
  assert.equal(matchesPaystackQuote('not-a-number', quote), false);
});
