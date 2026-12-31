
// backend/lib/paystack.js
// ONLY job: communicate with Paystack API.
// Supports wallet top-ups, Ghana Mobile Money payouts,
// OTP finalization, transfer verification and balance checks.

const PAYSTACK_BASE = 'https://api.paystack.co';

function getSecret() {
  const key = process.env.PAYSTACK_SECRET_KEY || '';

  if (!key) {
    throw new Error('PAYSTACK_SECRET_KEY is missing on server');
  }

  return key;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

function normalizePhone(phone) {
  let value = String(phone || '').trim().replace(/[\s-]/g, '');

  if (value.startsWith('+233')) {
    value = '0' + value.slice(4);
  }

  return value;
}

function getBankCode(network) {
  const value = String(network || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/_/g, '');

  const codes = {
    MTN: 'MTN',
    YELLO: 'MTN',
    TELECEL: 'VOD',
    VODAFONE: 'VOD',
    VOD: 'VOD',
    ATL: 'ATL',
    AT: 'ATL',
    ATPREMIUM: 'ATL',
    AIRTELTIGO: 'ATL',
  };

  const code = codes[value];

  if (!code) {
    throw new Error('Unsupported Ghana Mobile Money network');
  }

  return code;
}

// --------------------------------------------------
// SHARED PAYSTACK REQUEST
// --------------------------------------------------

async function paystackRequest(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(`${PAYSTACK_BASE}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${getSecret()}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data.status) {
      throw new Error(
        data.message || `Paystack request failed (${response.status})`
      );
    }

    return data;

  } finally {
    clearTimeout(timeout);
  }
}

// --------------------------------------------------
// CHECK PAYSTACK MERCHANT BALANCE
// --------------------------------------------------

export async function paystackGetBalance(currency = 'GHS') {
  const requestedCurrency = String(currency || 'GHS')
    .trim()
    .toUpperCase();

  if (!/^[A-Z]{3}$/.test(requestedCurrency)) {
    throw new Error('Invalid balance currency');
  }

  const result = await paystackRequest('/balance');

  const balances = Array.isArray(result.data)
    ? result.data
    : [];

  const matchingBalance = balances.find(
    item =>
      String(item.currency || '').toUpperCase() === requestedCurrency
  );

  if (!matchingBalance) {
    throw new Error(
      `Paystack returned no ${requestedCurrency} merchant balance`
    );
  }

  const balancePesewas = Number(matchingBalance.balance);

  if (!Number.isSafeInteger(balancePesewas) || balancePesewas < 0) {
    throw new Error('Paystack returned an invalid merchant balance');
  }

  return {
    ok: true,
    currency: requestedCurrency,
    balancePesewas,
    balanceGHS: balancePesewas / 100,
    data: result,
  };
}

// --------------------------------------------------
// CHECK WHETHER MERCHANT BALANCE CAN COVER PAYOUT
// --------------------------------------------------

export async function paystackCheckTransferBalance({
  amountGHS,
  estimatedFeeGHS = 1,
}) {
  const amount = Number(amountGHS);
  const fee = Number(estimatedFeeGHS);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Invalid payout amount for balance check');
  }

  if (!Number.isFinite(fee) || fee < 0) {
    throw new Error('Invalid estimated transfer fee');
  }

  if (
    Math.round(amount * 100) !== amount * 100 ||
    Math.round(fee * 100) !== fee * 100
  ) {
    throw new Error('Payout amount and fee must have at most 2 decimals');
  }

  const balance = await paystackGetBalance('GHS');

  const amountPesewas = Math.round(amount * 100);
  const feePesewas = Math.round(fee * 100);
  const requiredPesewas = amountPesewas + feePesewas;

  return {
    ok: true,
    sufficient: balance.balancePesewas >= requiredPesewas,
    currency: 'GHS',
    availableBalanceGHS: balance.balanceGHS,
    payoutAmountGHS: amount,
    estimatedFeeGHS: fee,
    requiredBalanceGHS: requiredPesewas / 100,
    shortfallGHS: Math.max(
      0,
      (requiredPesewas - balance.balancePesewas) / 100
    ),
  };
}

// --------------------------------------------------
// WALLET TOP-UP
// --------------------------------------------------

export async function paystackInit({
  email,
  amountGHS,
  amount,
  reference,
  callback_url,
  metadata
}) {
  const ghs = Number(amountGHS ?? amount);

  if (!Number.isFinite(ghs) || ghs <= 0) {
    throw new Error('Enter a valid amount');
  }

  // Convert GHS to integer pesewas once. JavaScript floating-point
  // representation can put values such as 5.11 * 100 a tiny fraction above or below 511.
  // Allow only that tiny representation error, not genuine fractions of a pesewa.
  const amountPesewas = Math.round(ghs * 100);
  if (Math.abs((ghs * 100) - amountPesewas) > 1e-7) {
    throw new Error('Amount must have at most 2 decimal places');
  }

  if (!reference || typeof reference !== 'string') {
    throw new Error('Reference is required');
  }

  if (!isValidEmail(email)) {
    throw new Error('Valid email is required for Paystack');
  }

  const data = await paystackRequest('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email: String(email).trim().toLowerCase(),
      amount: amountPesewas,
      reference,
      callback_url,
      currency: 'GHS',
      metadata: metadata || {},
    }),
  });

  return {
    ok: true,
    status: 200,
    authorization_url: data.data.authorization_url,
    reference: data.data.reference,
    currency: data.data.currency || 'GHS',
    data,
  };
}

// --------------------------------------------------
// VERIFY WALLET TOP-UP
// --------------------------------------------------

export async function paystackVerify(reference) {
  if (!reference || typeof reference !== 'string') {
    throw new Error('Reference required');
  }

  const data = await paystackRequest(
    `/transaction/verify/${encodeURIComponent(reference)}`
  );

  return {
    ok: true,
    status: 200,
    paid: data.data.status === 'success',
    paystackStatus: data.data.status,
    amountGHS: Number(data.data.amount || 0) / 100,
    currency: String(data.data.currency || '').toUpperCase(),
    reference: data.data.reference,
    email: data.data.customer?.email || '',
    channel: data.data.channel || '',
    paidAt: data.data.paid_at || null,
    feePesewas: Number.isSafeInteger(data.data.fees) && data.data.fees >= 0
      ? data.data.fees
      : null,
    data,
  };
}

// --------------------------------------------------
// CREATE MOBILE MONEY RECIPIENT
// --------------------------------------------------

export async function paystackCreateMomoRecipient({
  name,
  phone,
  network,
  email,
}) {
  const recipientName = String(name || '').trim();
  const accountNumber = normalizePhone(phone);
  const bankCode = getBankCode(network);

  if (!recipientName) {
    throw new Error('Recipient name is required');
  }

  if (!/^0\d{9}$/.test(accountNumber)) {
    throw new Error('Valid Ghana Mobile Money number is required');
  }

  const body = {
    type: 'mobile_money',
    name: recipientName,
    account_number: accountNumber,
    bank_code: bankCode,
    currency: 'GHS',
    description: 'AMG customer withdrawal',
  };

  if (isValidEmail(email)) {
    body.email = String(email).trim().toLowerCase();
  }

  const result = await paystackRequest('/transferrecipient', {
    method: 'POST',
    body: JSON.stringify(body),
  });

  const recipient = result.data;

  if (!recipient?.recipient_code) {
    throw new Error('Paystack did not return a recipient code');
  }

  return {
    ok: true,
    recipientCode: recipient.recipient_code,
    recipientName: recipient.name,
    accountNumber,
    bankCode,
    currency: recipient.currency || 'GHS',
    data: result,
  };
}

// --------------------------------------------------
// INITIATE MOBILE MONEY PAYOUT
// --------------------------------------------------

export async function paystackTransfer({
  amountGHS,
  recipientCode,
  reference,
  reason = 'AMG wallet withdrawal',
}) {
  const ghs = Number(amountGHS);

  if (!Number.isFinite(ghs) || ghs <= 0) {
    throw new Error('Invalid payout amount');
  }

  if (Math.round(ghs * 100) !== ghs * 100) {
    throw new Error('Payout amount must have at most 2 decimals');
  }

  if (!recipientCode || typeof recipientCode !== 'string') {
    throw new Error('Paystack recipient code is required');
  }

  if (!reference || typeof reference !== 'string') {
    throw new Error('Stable payout reference is required');
  }

  if (
    reference.length < 16 ||
    reference.length > 50 ||
    !/^[a-z0-9_-]+$/.test(reference)
  ) {
    throw new Error('Invalid Paystack transfer reference');
  }

  const result = await paystackRequest('/transfer', {
    method: 'POST',
    body: JSON.stringify({
      source: 'balance',
      amount: Math.round(ghs * 100),
      currency: 'GHS',
      recipient: recipientCode,
      reference,
      reason: String(reason).slice(0, 100),
    }),
  });

  return {
    ok: true,
    reference: result.data.reference,
    transferCode: result.data.transfer_code || null,
    transferStatus: String(result.data.status || 'pending').toLowerCase(),
    amountGHS: Number(result.data.amount || 0) / 100,
    currency: String(result.data.currency || '').trim().toUpperCase(),
    feeChargedPesewas: Number.isSafeInteger(result.data.fee_charged) && result.data.fee_charged >= 0
      ? result.data.fee_charged
      : null,
    data: result,
  };
}

// --------------------------------------------------
// FINALIZE PAYOUT USING PAYSTACK OTP
// --------------------------------------------------

export async function paystackFinalizeTransfer({
  transferCode,
  otp,
}) {
  const code = String(transferCode || '').trim();
  const pin = String(otp || '').trim();

  if (!code) {
    throw new Error('Paystack transfer code is required');
  }

  if (!/^\d{4,8}$/.test(pin)) {
    throw new Error('Enter a valid Paystack OTP');
  }

  const result = await paystackRequest(
    '/transfer/finalize_transfer',
    {
      method: 'POST',
      body: JSON.stringify({
        transfer_code: code,
        otp: pin,
      }),
    }
  );

  const transfer = result.data || {};

  return {
    ok: true,
    reference: transfer.reference || null,
    transferCode: transfer.transfer_code || code,
    transferStatus: String(
      transfer.status || 'pending'
    ).toLowerCase(),
    amountGHS: Number(transfer.amount || 0) / 100,
    currency: String(transfer.currency || 'GHS').toUpperCase(),
    data: result,
  };
}

// --------------------------------------------------
// VERIFY MOBILE MONEY PAYOUT
// --------------------------------------------------

export async function paystackVerifyTransfer(reference) {
  if (!reference || typeof reference !== 'string') {
    throw new Error('Transfer reference is required');
  }

  const result = await paystackRequest(
    `/transfer/verify/${encodeURIComponent(reference)}`
  );

  const transfer = result.data;

  return {
    ok: true,
    reference: transfer.reference,
    transferCode: transfer.transfer_code || null,
    transferStatus: String(transfer.status || '').toLowerCase(),
    amountGHS: Number(transfer.amount || 0) / 100,
    currency: String(transfer.currency || '').toUpperCase(),
    feeChargedPesewas: Number.isSafeInteger(transfer.fee_charged) && transfer.fee_charged >= 0
      ? transfer.fee_charged
      : null,
    data: result,
  };
}
