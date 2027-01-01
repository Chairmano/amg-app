import nodemailer from 'nodemailer';
import { query } from './db.js';

const SUPPORT_EMAIL = String(process.env.SUPPORT_EMAIL || 'amgappgh@gmail.com').trim();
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
  if (!row?.reference || !['delivered', 'done'].includes(String(row.status || row.delivery_status || '').toLowerCase())) return false;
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

  const claimed = await query(
    `INSERT INTO customer_email_notifications (reference, user_id, recipient, status)
     VALUES ($1, $2, $3, 'sending')
     ON CONFLICT (reference) DO UPDATE
       SET status = 'sending', recipient = EXCLUDED.recipient,
           attempts = customer_email_notifications.attempts + 1,
           updated_at = NOW()
     WHERE customer_email_notifications.status IN ('pending', 'failed')
     RETURNING reference`,
    [row.reference, row.user_id || null, to]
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
       WHERE reference = $1`,
      [row.reference]
    );
    return true;
  } catch (error) {
    await query(
      `UPDATE customer_email_notifications
       SET status = 'failed', last_error = $2, updated_at = NOW()
       WHERE reference = $1`,
      [row.reference, String(error?.message || 'SMTP send failed').slice(0, 500)]
    ).catch(() => {});
    console.error('AMG customer delivery email failed:', {
      reference: row.reference,
      message: error?.message || 'SMTP send failed',
    });
    return false;
  }
}
