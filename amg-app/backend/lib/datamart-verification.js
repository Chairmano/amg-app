// DataMart MTN beneficiary verification.
// This check is advisory for new/frozen lines; it never forces a 1GB
// purchase or blocks a higher-capacity bundle.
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
  } else if (/^[1-9]\d{8}$/.test(phone)) {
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

  if (recommendation === 'activate_first') {
    return {
      servable: false,
      recommendation,
      cached: data.cached === true,
      message: String(data.message || ''),
      activationRequired: false,
      notice: 'This MTN number appears to be new and may take longer to receive data while the network activates it. We recommend starting with at least 1GB, but you can purchase a larger bundle now if you prefer. Activation may take up to 72 hours.',
    };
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
    return {
      phoneNumber: normalizedPhone,
      network: 'MTN',
      servable: null,
      recommendation: 'verification_unavailable',
      cached: false,
      message: 'MTN verification could not be completed right now.',
      activationRequired: false,
      notice: 'We could not verify this MTN number right now. You can continue with your purchase, but delivery may take longer if the number is new or not yet activated.',
      verificationUnavailable: true,
      checkedAt: new Date().toISOString(),
    };
  }

  const providerCode = String(body.code || '').trim().toUpperCase();

  if (response.status === 429 || providerCode === 'RATE_LIMIT_EXCEEDED') {
    const retryAfter = Math.max(1, Number(body.retryAfter) || 60);
    return {
      phoneNumber: normalizedPhone,
      network: 'MTN',
      servable: null,
      recommendation: 'verification_rate_limited',
      cached: false,
      message: 'DataMart verification rate limit reached.',
      activationRequired: false,
      notice: `MTN verification is busy. You can continue with your purchase, but delivery may take longer if the number is new or not yet activated. You may retry verification in ${retryAfter} seconds.`,
      verificationUnavailable: true,
      retryAfter,
      checkedAt: new Date().toISOString(),
    };
  }

  if (response.status === 503 || providerCode === 'VERIFY_UNAVAILABLE') {
    return {
      phoneNumber: normalizedPhone,
      network: 'MTN',
      servable: null,
      recommendation: 'verification_unavailable',
      cached: false,
      message: 'DataMart verification is temporarily unavailable.',
      activationRequired: false,
      notice: 'MTN verification is temporarily unavailable. You can continue with your purchase, but delivery may take longer if the number is new or not yet activated.',
      verificationUnavailable: true,
      checkedAt: new Date().toISOString(),
    };
  }

  if (!response.ok || body.status !== 'success' || !body.data) {
    return {
      phoneNumber: normalizedPhone,
      network: 'MTN',
      servable: null,
      recommendation: 'verification_unavailable',
      cached: false,
      message: 'DataMart returned an unexpected verification response.',
      activationRequired: false,
      notice: 'We could not complete the MTN number check. You can continue with your purchase, but delivery may take longer if the number is new or not yet activated.',
      verificationUnavailable: true,
      checkedAt: new Date().toISOString(),
    };
  }

  return {
    phoneNumber: normalizedPhone,
    network: 'MTN',
    ...evaluateMtnVerification(body.data, capacity),
    checkedAt: new Date().toISOString(),
  };
}
