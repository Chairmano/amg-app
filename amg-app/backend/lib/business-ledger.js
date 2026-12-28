import crypto from 'node:crypto';

function money(value) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.round((number + Number.EPSILON) * 100) / 100
    : null;
}

// Idempotently posts the sale and provider cost only after delivery is confirmed.
// Wallet and Quick Purchase channels share the same accounting rules.
export async function recordBusinessPurchaseLedger(client, {
  transactionId,
  reference,
  userId,
  service,
  sellingPrice,
  providerCost,
  network = null,
  checkerType = null,
  phone = null,
  sourceType = 'wallet_purchase',
}) {
  const saleAmount = money(sellingPrice);
  const costAmount = money(providerCost);

  if (
    !transactionId ||
    !reference ||
    !['data', 'checker'].includes(String(service).toLowerCase()) ||
    saleAmount === null ||
    costAmount === null ||
    saleAmount <= 0 ||
    costAmount < 0 ||
    !['wallet_purchase', 'quick_purchase'].includes(sourceType)
  ) {
    throw new Error('Invalid service-purchase accounting data.');
  }

  const normalizedService = String(service).toLowerCase();
  const category = normalizedService === 'data' ? 'data_sale' : 'checker_sale';
  const description = normalizedService === 'data'
    ? `${network || 'Data'} data sale to ${phone || 'customer'}`
    : `${checkerType || 'Result'} checker sale to ${phone || 'customer'}`;

  const metadata = JSON.stringify({
    userId,
    service: normalizedService,
    network,
    checkerType,
    phone,
    sourceType,
    sellingPrice: saleAmount,
    providerCost: costAmount,
    grossProfit: money(saleAmount - costAmount),
  });

  await client.query(
    `INSERT INTO business_ledger_entries
      (id, entry_type, category, direction, amount, currency,
       source_type, source_id, reference, description, cash_account_id,
       status, metadata, created_at, updated_at)
     VALUES ($1, 'revenue', $2, 'credit', $3, 'GHS',
       $4, $5, $6, $7, NULL, 'posted', $8::jsonb, NOW(), NOW())
     ON CONFLICT (source_type, source_id, entry_type, category)
       WHERE source_type IS NOT NULL AND source_id IS NOT NULL
     DO NOTHING`,
    [
      crypto.randomUUID(), category, saleAmount, sourceType,
      transactionId, reference, description, metadata,
    ]
  );

  if (costAmount > 0) {
    await client.query(
      `INSERT INTO business_ledger_entries
        (id, entry_type, category, direction, amount, currency,
         source_type, source_id, reference, description, cash_account_id,
         status, metadata, created_at, updated_at)
       VALUES ($1, 'provider_cost', 'datamart_provider_cost', 'debit',
         $2, 'GHS', $3, $4, $5, $6, NULL, 'posted',
         $7::jsonb, NOW(), NOW())
       ON CONFLICT (source_type, source_id, entry_type, category)
         WHERE source_type IS NOT NULL AND source_id IS NOT NULL
       DO UPDATE SET
         amount = EXCLUDED.amount,
         metadata = EXCLUDED.metadata,
         status = CASE
           WHEN business_ledger_entries.status = 'reversed' THEN 'reversed'
           ELSE 'posted'
         END,
         updated_at = NOW()`,
      [
        crypto.randomUUID(), costAmount, sourceType, transactionId,
        reference, `DataMart cost for ${description}`, metadata,
      ]
    );
  }
}

// Record a provider debit immediately when the supplier balance change is
// verified, even if customer delivery is still outstanding. It is pending
// (not realized P&L) until the successful-delivery path promotes it to posted.
export async function recordPendingProviderCost(client, {
  transactionId,
  reference,
  userId = null,
  service = 'data',
  network = null,
  phone = null,
  sourceType = 'quick_purchase',
  evidence,
}) {
  const amount = money(evidence?.actualProviderCost);
  if (
    !transactionId ||
    !reference ||
    !['data', 'checker'].includes(String(service).toLowerCase()) ||
    !['quick_purchase', 'wallet_purchase'].includes(sourceType) ||
    evidence?.status !== 'confirmed' ||
    amount === null ||
    amount <= 0
  ) {
    return { recorded: false };
  }

  const metadata = JSON.stringify({
    userId,
    service: String(service).toLowerCase(),
    network,
    phone,
    sourceType,
    actualProviderCost: amount,
    reportedPrice: evidence.reportedPrice ?? null,
    balanceBefore: evidence.balanceBefore ?? null,
    balanceAfter: evidence.balanceAfter ?? null,
    evidenceSource: evidence.source,
    deliveryStatus: 'pending',
  });

  await client.query(
    `INSERT INTO business_ledger_entries
      (id, entry_type, category, direction, amount, currency,
       source_type, source_id, reference, description, cash_account_id,
       status, metadata, created_at, updated_at)
     VALUES ($1, 'provider_cost', 'datamart_provider_cost', 'debit',
       $2, 'GHS', $3, $4, $5, $6, NULL, 'pending', $7::jsonb, NOW(), NOW())
     ON CONFLICT (source_type, source_id, entry_type, category)
       WHERE source_type IS NOT NULL AND source_id IS NOT NULL
     DO UPDATE SET
       amount = EXCLUDED.amount,
       metadata = EXCLUDED.metadata,
       status = CASE
         WHEN business_ledger_entries.status IN ('posted','reversed')
           THEN business_ledger_entries.status
         ELSE 'pending'
       END,
       updated_at = NOW()`,
    [
      crypto.randomUUID(),
      amount,
      sourceType,
      transactionId,
      reference,
      `DataMart debit awaiting delivery confirmation for ${network || service} purchase to ${phone || 'customer'}`,
      metadata,
    ]
  );
  return { recorded: true, amount };
}

// Save Paystack's fee reported by the verified transaction API response.
// The 1.95% Ghana rate is used for the customer checkout estimate; the
// provider-reported fee remains the booked actual expense. A missing fee is
// explicitly marked unavailable, not zero.
export async function recordPaystackPaymentFee(client, {
  reference,
  feePesewas,
  channel = null,
}) {
  // Record the separately collected customer processing-fee recovery as a
  // credit, not as product revenue. This offsets the provider expense below.
  const paymentAmounts = await client.query(
    `SELECT amount, payment_total, paystack_fee_estimate, paystack_fee_rate
     FROM pending_payments
     WHERE reference = $1
     LIMIT 1`,
    [reference]
  );

  const payment = paymentAmounts.rows[0];
  // Recovery is the full surcharge collected above principal, including
  // Paystack's one-pesewa rounding allowance. The estimate column tracks
  // processor fee only; it is not the amount recovered from the customer.
  const recoveredFeeGHS = payment &&
    payment.payment_total !== null &&
    payment.payment_total !== undefined
      ? money(Number(payment.payment_total) - Number(payment.amount))
      : 0;

  if (recoveredFeeGHS > 0) {
    await client.query(
      `INSERT INTO business_ledger_entries
        (id, entry_type, category, direction, amount, currency,
         source_type, source_id, reference, description, cash_account_id,
         status, metadata, created_at, updated_at)
       VALUES ($1, 'recovery', 'paystack_payment_fee_recovery', 'credit',
         $2, 'GHS', 'paystack_payment', $3, $3,
         'Paystack processing fee collected separately from the customer at checkout.',
         NULL, 'posted', $4::jsonb, NOW(), NOW())
       ON CONFLICT (source_type, source_id, entry_type, category)
         WHERE source_type IS NOT NULL AND source_id IS NOT NULL
       DO UPDATE SET
         amount = EXCLUDED.amount,
         metadata = EXCLUDED.metadata,
         updated_at = NOW()`,
      [
        crypto.randomUUID(),
        recoveredFeeGHS,
        reference,
        JSON.stringify({
          reference,
          principalAmount: Number(payment.amount),
          paymentTotal: Number(payment.payment_total),
          recoveredFeeGHS,
          estimatedProcessorFeeGHS: payment.paystack_fee_estimate === null
            ? null
            : Number(payment.paystack_fee_estimate),
          roundingAdjustmentGHS: payment.paystack_fee_estimate === null
            ? null
            : Number((recoveredFeeGHS - Number(payment.paystack_fee_estimate)).toFixed(2)),
          feeRate: payment.paystack_fee_rate === null
            ? null
            : Number(payment.paystack_fee_rate),
        }),
      ]
    );
  }

  const validFee = Number.isSafeInteger(feePesewas) && feePesewas >= 0;

  if (!validFee) {
    await client.query(
      `UPDATE pending_payments
       SET paystack_fee_status = 'unavailable',
           updated_at = NOW()
       WHERE reference = $1
         AND COALESCE(paystack_fee_status, 'unknown') <> 'confirmed'`,
      [reference]
    );
    return { confirmed: false, feeGHS: null };
  }

  const feeGHS = money(feePesewas / 100);
  if (feeGHS === null || feeGHS < 0) {
    throw new Error('Paystack returned an invalid payment fee.');
  }

  await client.query(
    `UPDATE pending_payments
     SET paystack_fee = $2,
         paystack_fee_status = 'confirmed',
         paystack_fee_confirmed_at = COALESCE(paystack_fee_confirmed_at, NOW()),
         paystack_channel = COALESCE($3, paystack_channel),
         updated_at = NOW()
     WHERE reference = $1`,
    [reference, feeGHS, channel]
  );

  {
    await client.query(
      `INSERT INTO business_ledger_entries
        (id, entry_type, category, direction, amount, currency,
         source_type, source_id, reference, description, cash_account_id,
         status, metadata, created_at, updated_at)
       VALUES ($1, 'expense', 'paystack_payment_processing_fee', 'debit',
         $2, 'GHS', 'paystack_payment', $3, $3,
         'Paystack payment-processing fee confirmed by transaction verification.',
         NULL, 'posted', $4::jsonb, NOW(), NOW())
       ON CONFLICT (source_type, source_id, entry_type, category)
         WHERE source_type IS NOT NULL AND source_id IS NOT NULL
       DO UPDATE SET
         amount = EXCLUDED.amount,
         metadata = EXCLUDED.metadata,
         updated_at = NOW()`,
      [
        crypto.randomUUID(),
        feeGHS,
        reference,
        JSON.stringify({ reference, feePesewas, feeGHS, channel }),
      ]
    );
  }

  return { confirmed: true, feeGHS };
}


// Record Paystack's actual fee as soon as a transfer has a verified reference.
// This is separate from withdrawal service-fee revenue: failed/reversed payouts
// can still incur a provider cost even though AMG earns no withdrawal fee.
export async function recordPaystackWithdrawalFee(client, {
  transactionId,
  payoutReference,
  feePesewas,
  transferStatus = null,
  createdBy = null,
}) {
  if (!transactionId || !payoutReference) {
    throw new Error('Withdrawal ID and Paystack payout reference are required.');
  }

  const validFee = Number.isSafeInteger(feePesewas) && feePesewas >= 0;

  if (!validFee) {
    await client.query(
      `UPDATE transactions
       SET payout_fee_status = 'unavailable'
       WHERE id = $1
         AND payout_reference = $2
         AND COALESCE(payout_fee_status, 'unknown') <> 'confirmed'`,
      [transactionId, payoutReference]
    );
    return { confirmed: false, feeGHS: null };
  }

  const feeGHS = money(feePesewas / 100);
  if (feeGHS === null || feeGHS < 0) {
    throw new Error('Paystack returned an invalid withdrawal transfer fee.');
  }

  const updated = await client.query(
    `UPDATE transactions
     SET payout_fee = $2,
         payout_fee_status = 'confirmed',
         payout_fee_confirmed_at = COALESCE(payout_fee_confirmed_at, NOW())
     WHERE id = $1
       AND payout_reference = $3
     RETURNING id`,
    [transactionId, feeGHS, payoutReference]
  );

  if (!updated.rows.length) {
    throw new Error('Could not attach the verified Paystack fee to this withdrawal.');
  }

  // Zero is a valid confirmed fee. Upsert it too, so stale non-zero records
  // cannot remain in the ledger after a later verified zero-fee response.
  await client.query(
    `INSERT INTO business_ledger_entries (
      id, entry_type, category, direction, amount, currency,
      source_type, source_id, reference, description, status,
      cash_account_id, metadata, created_by, created_at, updated_at
    )
    VALUES (
      $1,'expense','paystack_withdrawal_transfer_fee','debit',$2,'GHS',
      'withdrawal_payout',$3,$4,$5,'posted',NULL,$6::jsonb,$7,NOW(),NOW()
    )
    ON CONFLICT (
      source_type, source_id, entry_type, category
    )
    WHERE source_type IS NOT NULL AND source_id IS NOT NULL
    DO UPDATE SET
      amount = EXCLUDED.amount,
      metadata = EXCLUDED.metadata,
      updated_at = NOW()`,
    [
      crypto.randomUUID(),
      feeGHS,
      transactionId,
      payoutReference,
      'Actual Paystack transfer fee confirmed by verify-transfer.',
      JSON.stringify({
        withdrawalTransactionId: transactionId,
        payoutReference,
        feeChargedPesewas: feePesewas,
        feeChargedGHS: feeGHS,
        currency: 'GHS',
        transferStatus,
      }),
      createdBy,
    ]
  );

  return { confirmed: true, feeGHS };
}
