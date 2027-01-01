// Hubtel Ghana Mobile Money verification.
// Uses the live wallet verification endpoint and checks all three channels,
// so mobile-number portability is handled by the wallet registration result,
// not by guessing from the phone prefix.
const CHANNELS = [
  { code: 'mtn-gh', network: 'MTN', label: 'MTN Mobile Money' },
  { code: 'vodafone-gh', network: 'TELECEL', label: 'Telecel Cash' },
  { code: 'tigo-gh', network: 'AT_PREMIUM', label: 'AT Money' },
];

function normalizeGhanaPhone(input) {
  let phone = String(input || '').trim().replace(/[\\s()-]/g, '');
  if (phone.startsWith('+233')) phone = '0' + phone.slice(4);
  else if (phone.startsWith('233')) phone = '0' + phone.slice(3);
  if (!/^0\\d{9}$/.test(phone)) {
    throw Object.assign(new Error('Enter a valid 10-digit Ghana mobile number.'), { status: 400 });
  }
  return phone;
}

function hubtelConfig() {
  const account = String(process.env.HUBTEL_COLLECTION_ACCOUNT_NUMBER || '').trim();
  const id = String(process.env.HUBTEL_API_ID || '').trim();
  const key = String(process.env.HUBTEL_API_KEY || '').trim();
  if (!account || !id || !key) {
    throw Object.assign(
      new Error('MoMo recipient verification is not configured. Hubtel verification credentials and IP allowlisting are required.'),
      { status: 503, code: 'HUBTEL_NOT_CONFIGURED' }
    );
  }
  return { account, authorization: 'Basic ' + Buffer.from(id + ':' + key).toString('base64') };
}

async function verifyChannel(config, phone, channel) {
  const url = new URL(
    `https://rnv.hubtel.com/v2/merchantaccount/merchants/${encodeURIComponent(config.account)}/mobilemoney/verify`
  );
  url.searchParams.set('channel', channel.code);
  url.searchParams.set('customerMsisdn', '233' + phone.slice(1));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: config.authorization, Accept: 'application/json' },
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));

    if (response.status === 404) return { match: false, channel };
    if (response.status === 400 && String(body.responseCode || body.ResponseCode || '') === '2001') {
      return { match: false, channel };
    }
    if (!response.ok) {
      throw Object.assign(
        new Error(`Hubtel verification service returned HTTP ${response.status}.`),
        { status: 503, code: 'HUBTEL_UPSTREAM_ERROR' }
      );
    }

    const code = String(body.responseCode || body.ResponseCode || '');
    const data = body.data || body.Data || {};
    const isRegistered = data.isRegistered === true || String(data.isRegistered).toLowerCase() === 'true';
    const name = String(data.name || '').trim();

    if (code === '0000' && isRegistered && name && String(data.status || 'active').toLowerCase() === 'active') {
      return { match: true, channel, name };
    }
    if (code === '3000' || code === '2001' || (code === '0000' && !isRegistered)) {
      return { match: false, channel };
    }
    throw Object.assign(
      new Error('Hubtel could not verify the wallet on one of the supported networks.'),
      { status: 503, code: 'HUBTEL_INDETERMINATE' }
    );
  } catch (error) {
    if (error.name === 'AbortError') {
      throw Object.assign(new Error('Hubtel recipient verification timed out.'), { status: 503, code: 'HUBTEL_TIMEOUT' });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyGhanaMomoRecipient(input) {
  const phone = normalizeGhanaPhone(input);
  const config = hubtelConfig();

  // A single active wallet match determines the actual network, including
  // ported numbers. Any upstream uncertainty blocks verification and payout.
  const results = await Promise.all(CHANNELS.map(channel => verifyChannel(config, phone, channel)));
  const matches = results.filter(result => result.match);

  if (matches.length === 0) {
    throw Object.assign(new Error('No active Ghana Mobile Money wallet was found for this number.'), { status: 422, code: 'MOMO_NOT_FOUND' });
  }
  if (matches.length !== 1) {
    throw Object.assign(new Error('The number matched more than one network. Contact support before requesting a withdrawal.'), { status: 422, code: 'MOMO_AMBIGUOUS' });
  }

  const match = matches[0];
  return {
    phone,
    network: match.channel.network,
    networkLabel: match.channel.label,
    recipientName: match.name,
    provider: 'hubtel',
    verifiedAt: new Date().toISOString(),
  };
}
