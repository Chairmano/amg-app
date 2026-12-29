// DataMart MTN beneficiary verification.
// Keep this integration disabled until DataMart raises the documented
// two-checks-per-minute limit for AMG's API key.
const DATAMART_BASE = (
  process.env.DATAMART_BASE || 'https://api.datamartgh.shop'
).replace(/\/+$/, '');

function makeVerificationError(message, statusCode = 503, code = 'VERIFY_UNAVAILABLE', extra = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  Object.assign(error, extra);
  return error;
}

export function isMtnVerificationEnabled() {
  return String(process.env.DATAMART_MTN_VERIFY_ENABLED || '').toLowerCase() === 'true';
}

export function normalizeMtnPhone(value) {
  let phone = String(value || '').trim().replace(/[\s()-]/g, '');

  if (phone.startsWith('+233')) {
    phone = `0${phone.slice(4)}`;
  } else if (phone.startsWith('233')) {
    phone = `0${phone.slice(3)}`;
  } else if (/^\d{9}$/.test(phone)) {
    phone = `0${phone}`;
  }

  return /^0\d{9}$/.test(phone) ? phone : null;
}

export function evaluateMtnVerification(data, capacity) {
  if (!data || typeof data.servable !== 'boolean') {
    throw makeVerificationError(
      'AMG could not confirm whether this MTN number can receive data. No payment has been taken. Please try again.',
      502,
      'INVALID_VERIFY_RESPONSE'
    );
  }

  if (data.network && String(data.network).trim().toUpperCase() !== 'MTN') {
    throw makeVerificationError(
      'The provider returned an unexpected network for this MTN number. No payment has been taken.',
      502,
      'UNEXPECTED_VERIFY_NETWORK'
    );
  }

  const recommendation = String(data.recommendation || '').trim().toLowerCase();

  if (data.servable === true) {
    return {
      servable: true,
      recommendation: recommendation || 'sell_any',
      cached: data.cached === true,
      message: String(data.message || 'This MTN number can receive data.'),
      activationRequired: false,
      notice: null,
    };
  }

  if (recommendation === 'activate_first' && Number(capacity) === 1) {
    return {
      servable: false,
      recommendation,
      cached: data.cached === true,
      message: String(data.message || ''),
      activationRequired: true,
      notice: 'AMG has checked this MTN number and found that it needs first-time activation. Your 1GB bundle is the activation bundle. Allow up to 72 hours before buying a larger bundle for this number.',
    };
  }

  if (recommendation === 'activate_first') {
    throw makeVerificationError(
      'This MTN number is new and must be activated first. Please buy the 1GB MTN bundle, then allow up to 72 hours before purchasing a larger bundle.',
      400,
      'MTN_ACTIVATION_BUNDLE_REQUIRED'
    );
  }

  throw makeVerificationError(
    String(data.message || 'This MTN number cannot currently receive data. Please check the number or contact AMG support.'),
    400,
    'MTN_NUMBER_NOT_SERVABLE'
  );
}

export async function verifyMtnDataOrder({ phone, capacity }) {
  const normalizedPhone = normalizeMtnPhone(phone);

  if (!normalizedPhone) {
    throw makeVerificationError(
      'Enter a valid Ghana MTN number before continuing.',
      400,
      'INVALID_PHONE'
    );
  }

  const apiKey = String(process.env.DATAMART_API_KEY || '').trim();

  if (!apiKey) {
    throw makeVerificationError(
      'MTN number verification is not configured. No payment has been taken.',
      503,
      'VERIFY_NOT_CONFIGURED'
    );
  }

  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': apiKey,
  };

  const apiSecret = String(process.env.DATAMART_API_SECRET || '').trim();
  if (apiSecret) headers['X-API-Secret'] = apiSecret;

  let response;
  let body = {};

  try {
    response = await fetch(`${DATAMART_BASE}/api/developer/verify-number`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ phoneNumber: normalizedPhone }),
      signal: AbortSignal.timeout(15000),
    });

    body = await response.json().catch(() => ({}));
  } catch {
    throw makeVerificationError(
      'MTN number verification is temporarily unavailable. No payment has been taken. Please try again shortly.',
      503,
      'VERIFY_UNAVAILABLE'
    );
  }

  const providerCode = String(body.code || '').trim().toUpperCase();

  if (response.status === 429 || providerCode === 'RATE_LIMIT_EXCEEDED') {
    const retryAfter = Math.max(1, Number(body.retryAfter) || 60);
    throw makeVerificationError(
      `MTN number verification is busy. Please wait ${retryAfter} seconds and try again. No payment has been taken.`,
      503,
      'RATE_LIMIT_EXCEEDED',
      { retryAfter }
    );
  }

  if (response.status === 503 || providerCode === 'VERIFY_UNAVAILABLE') {
    throw makeVerificationError(
      'MTN number verification is temporarily unavailable. No payment has been taken. Please try again shortly.',
      503,
      'VERIFY_UNAVAILABLE'
    );
  }

  if (!response.ok || body.status !== 'success' || !body.data) {
    const statusCode = response.status >= 500 ? 503 : (response.status || 502);
    throw makeVerificationError(
      'AMG could not verify this MTN number. No payment has been taken. Please check the number or try again.',
      statusCode,
      providerCode || 'VERIFY_FAILED'
    );
  }

  return {
    phoneNumber: normalizedPhone,
    network: 'MTN',
    ...evaluateMtnVerification(body.data, capacity),
    checkedAt: new Date().toISOString(),
  };
}
