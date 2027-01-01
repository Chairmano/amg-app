import webpush from 'web-push';
import { query } from './db.js';

const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
const contact = String(process.env.VAPID_SUBJECT || 'mailto:admin@amg-app.com').trim();
const configured = Boolean(publicKey && privateKey);

if (configured) {
  webpush.setVapidDetails(contact, publicKey, privateKey);
}

export function pushIsConfigured() {
  return configured;
}

export function getPushPublicKey() {
  return configured ? publicKey : null;
}

async function sendToRows(rows, payload) {
  if (!configured || !rows.length) return { sent: 0, failed: 0, disabled: !configured };
  const body = JSON.stringify({
    title: String(payload?.title || 'AMG update').slice(0, 120),
    body: String(payload?.body || '').slice(0, 220),
    url: String(payload?.url || '/dashboard.html').slice(0, 500),
    tag: String(payload?.tag || 'amg-update').slice(0, 100),
  });
  let sent = 0;
  let failed = 0;
  await Promise.all(rows.map(async row => {
    try {
      await webpush.sendNotification({
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      }, body, { TTL: 60 * 60, urgency: 'normal' });
      sent += 1;
    } catch (error) {
      failed += 1;
      if (error.statusCode === 404 || error.statusCode === 410) {
        await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [row.endpoint]).catch(() => {});
      } else {
        console.warn('AMG push delivery failed:', error.statusCode || error.message);
      }
    }
  }));
  return { sent, failed, disabled: false };
}

export async function sendPushToUser(userId, payload) {
  if (!configured) return { sent: 0, failed: 0, disabled: true };
  const result = await query(
    'SELECT endpoint,p256dh,auth FROM push_subscriptions WHERE user_id=$1',
    [userId]
  );
  return sendToRows(result.rows, payload);
}

export async function sendPushToAdmins(payload) {
  if (!configured) return { sent: 0, failed: 0, disabled: true };
  const result = await query(
    `SELECT s.endpoint,s.p256dh,s.auth
     FROM push_subscriptions s
     JOIN users u ON u.id=s.user_id
     WHERE u.role='admin' AND u.blocked=false`
  );
  return sendToRows(result.rows, payload);
}

export async function sendPushToCustomers(payload) {
  if (!configured) return { sent: 0, failed: 0, disabled: true };
  const result = await query(
    `SELECT s.endpoint,s.p256dh,s.auth
     FROM push_subscriptions s
     JOIN users u ON u.id=s.user_id
     WHERE COALESCE(u.role,'user') <> 'admin' AND u.blocked=false`
  );
  return sendToRows(result.rows, payload);
}
