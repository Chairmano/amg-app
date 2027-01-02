import nodemailer from 'nodemailer';
import { query } from './db.js';

const SUPPORT_EMAIL = String(process.env.SUPPORT_EMAIL || 'amgappgh@gmail.com').trim();
const MAX_EMAIL_ATTEMPTS = 8;
const STALE_SENDING_MINUTES = 10;
let transporter;

function getTransporter() {
  if (transporter) return transporter;
  const host = String(process.env.SMTP_HOST || '').trim();
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '');
  const port = Number(process.env.SMTP_PORT || 465);
  if (!host || !user || !pass || !Number.isInteger(port)) {
    throw new Error('Customer email SMTP configuration is incomplete.');
  }
  transporter = nodemailer.createTransport({
    host, port,
    secure: String(process.env.SMTP_SECURE || 'true').toLowerCase() === 'true',
    auth: { user, pass },
  });
  return transporter;
}

export async function sendDeliveryConfirmation(row) {
  const deliveryStates = [row?.status, row?.delivery_status].map(value => String(value || '').toLowerCase());
  if (!row?.reference || !deliveryStates.some(state => ['delivered', 'done'].includes(state))) return false;
  const recipient = await query(
    `SELECT COALESCE(NULLIF(TRIM(u.email), ''), NULLIF(TRIM(p.email), '')) AS email,
            COALESCE(NULLIF(TRIM(u.full_name), ''), 'Customer') AS full_name
     FROM pending_payments p
     LEFT JOIN users u ON u.id = p.user_id
     WHERE p.reference = $1
     LIMIT 1`,
    [row.reference]
  );
  const to = String(recipient.rows[0]?.email || '').trim();
  if (!to) return false;

  // A crashed send is reclaimable after ten minutes. The conditional upsert
  // makes the claim atomic, so concurrent workers cannot send the same email.
  const claimed = await query(
    `INSERT INTO customer_email_notifications
       (reference, user_id, recipient, status, attempts)
     VALUES ($1, $2, $3, 'sending', 1)
     ON CONFLICT (reference) DO UPDATE
       SET status = 'sending', recipient = EXCLUDED.recipient,
           attempts = customer_email_notifications.attempts + 1,
           updated_at = NOW()
     WHERE customer_email_notifications.attempts < $4
       AND (
         customer_email_notifications.status IN ('pending', 'failed')
         OR (
           customer_email_notifications.status = 'sending'
           AND customer_email_notifications.updated_at < NOW() - ($5 * INTERVAL '1 minute')
         )
       )
     RETURNING reference`,
    [row.reference, row.user_id || null, to, MAX_EMAIL_ATTEMPTS, STALE_SENDING_MINUTES]
  );
  if (!claimed.rows.length) return false;

  const bundle = row.bundle && typeof row.bundle === 'object'
    ? row.bundle
    : (() => { try { return JSON.parse(row.bundle || '{}'); } catch { return {}; } })();
  const product = String(bundle.bundleName || bundle.productName || (row.service === 'checker' ? 'Result Checker' : 'Data Bundle'));
  const amount = Number(row.amount || 0).toFixed(2);
  const name = recipient.rows[0]?.full_name || 'Customer';
  const subject = `AMG delivery confirmed — ${row.reference}`;
  const textBody = [
    `Hello ${name},`,
    '',
    'Your AMG purchase has been successfully delivered.',
    `Product: ${product}`,
    `Amount: GH₵${amount}`,
    `Reference: ${row.reference}`,
    '',
    'Thank you for choosing AMG.',
    `Need help? Contact ${SUPPORT_EMAIL}.`,
  ].join('\n');

  try {
    await getTransporter().sendMail({
      from: { name: 'AMG Support', address: String(process.env.SMTP_USER).trim() },
      to, replyTo: SUPPORT_EMAIL, subject, text: textBody,
    });
    await query(
      `UPDATE customer_email_notifications
       SET status = 'sent', sent_at = NOW(), last_error = NULL, updated_at = NOW()
       WHERE reference = $1 AND status = 'sending'`,
      [row.reference]
    );
    return true;
  } catch (error) {
    await query(
      `UPDATE customer_email_notifications
       SET status = 'failed', last_error = $2, updated_at = NOW()
       WHERE reference = $1 AND status = 'sending'`,
      [row.reference, String(error?.message || 'SMTP send failed').slice(0, 500)]
    ).catch(() => {});
    console.error('AMG customer delivery email failed:', {
      reference: row.reference,
      message: error?.message || 'SMTP send failed',
    });
    return false;
  }
}

// Called periodically by the backend. Only confirmed deliveries are eligible;
// pending/processing orders are never emailed.
export async function retryDeliveryConfirmationEmails(limit = 25) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
  const result = await query(
    `SELECT p.*
     FROM pending_payments p
     JOIN customer_email_notifications n ON n.reference = p.reference
     WHERE (p.status IN ('delivered', 'done') OR p.delivery_status = 'delivered')
       AND n.attempts < $1
       AND (
         n.status IN ('pending', 'failed')
         OR (n.status = 'sending' AND n.updated_at < NOW() - ($2 * INTERVAL '1 minute'))
       )
     ORDER BY n.updated_at ASC
     LIMIT $3`,
    [MAX_EMAIL_ATTEMPTS, STALE_SENDING_MINUTES, safeLimit]
  );

  let sent = 0;
  for (const row of result.rows) {
    if (await sendDeliveryConfirmation(row)) sent += 1;
  }
  return { checked: result.rows.length, sent };
}


export async function sendEmailVerification(to, name, token) {
  const base = String(process.env.FRONTEND_URL || 'https://amg-app-frontend.vercel.app').replace(/\\/+$/, '');
  const link = base + '/index.html?verifyEmail=' + encodeURIComponent(token);
  await getTransporter().sendMail({from:{name:'AMG Account Security',address:String(process.env.SMTP_USER).trim()},to,replyTo:SUPPORT_EMAIL,subject:'Verify your AMG email address',text:[`Hello ${name || 'there'},`,'','Please verify your email address to activate your AMG account:',link,'','This link expires in 30 minutes. If you did not create an AMG account, ignore this email.','','AMG Support'].join('\\n')});
}
export async function sendLoginSecurityAlert(user, req, method='Password') {
  const to=String(user?.email||'').trim(); if(!to) return false;
  const when=new Date().toISOString();
  const ua=String(req?.get?.('user-agent')||'Unknown device').slice(0,240);
  const city=String(req?.headers?.['x-vercel-ip-city']||'').replace(/[<>]/g,'').slice(0,80);
  const region=String(req?.headers?.['x-vercel-ip-country-region']||'').replace(/[<>]/g,'').slice(0,80);
  const country=String(req?.headers?.['x-vercel-ip-country']||'').replace(/[<>]/g,'').slice(0,80);
  const location=[city,region,country].filter(Boolean).join(', ')||'Unavailable';
  try { await getTransporter().sendMail({from:{name:'AMG Account Security',address:String(process.env.SMTP_USER).trim()},to,replyTo:SUPPORT_EMAIL,subject:'New sign-in to your AMG account',text:[`Hello ${user.full_name||user.fullName||'AMG customer'},`,'','Your AMG account was just signed into successfully.',`Time (UTC): ${when}`,`Method: ${method}`,`Device / browser: ${ua}`,`Approximate location: ${location}`,'','If this was you, no action is needed. If you do not recognise this activity, change your password as soon as possible and contact AMG Support at '+SUPPORT_EMAIL+'.','','AMG Account Security'].join('\\n')}); return true; }
  catch(error){console.error('AMG login security email failed:',{userId:user.id,message:error?.message||'SMTP send failed'});return false;}
}
