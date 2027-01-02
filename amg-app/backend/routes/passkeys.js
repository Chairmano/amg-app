import express from 'express';
import crypto from 'crypto';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { query } from '../lib/db.js';
import { sendLoginSecurityAlert } from '../lib/email.js';
import { authRequired, signToken } from '../lib/auth.js';

const router = express.Router();
const RP_NAME = process.env.WEBAUTHN_RP_NAME || 'AMG Multi-Digital Services';
const RP_ID = process.env.WEBAUTHN_RP_ID || 'amg-app-frontend.vercel.app';
const ORIGIN = process.env.WEBAUTHN_ORIGIN || 'https://amg-app-frontend.vercel.app';

function setAuthCookie(res, token, rememberMe) {
  res.cookie('token', token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production',
    sameSite: 'none', maxAge: (rememberMe ? 30 : 7) * 24 * 60 * 60 * 1000, path: '/',
  });
}
function publicUser(user) {
  return {
    id: user.id, fullName: user.full_name, full_name: user.full_name,
    email: user.email, phone: user.phone, amgId: user.amg_id, amg_id: user.amg_id,
    balance: Number(user.balance || 0), totalDeposits: Number(user.total_deposits || 0),
    totalSpent: Number(user.total_spent || 0), role: user.role || 'user',
    blocked: !!user.blocked, agentTier: user.agent_tier || 'bronze',
  };
}
async function saveChallenge(userId, purpose, challenge) {
  await query('DELETE FROM webauthn_challenges WHERE expires_at < NOW()');
  const id = crypto.randomUUID();
  await query(
    `INSERT INTO webauthn_challenges (id,user_id,purpose,challenge,expires_at)
     VALUES ($1,$2,$3,$4,NOW() + INTERVAL '5 minutes')`,
    [id, userId, purpose, challenge]
  );
  return id;
}
async function consumeChallenge(id, userId, purpose) {
  const found = await query(
    `DELETE FROM webauthn_challenges
     WHERE id=$1 AND user_id=$2 AND purpose=$3 AND expires_at>NOW()
     RETURNING challenge`,
    [id, userId, purpose]
  );
  return found.rows[0]?.challenge || null;
}
function fail(res, error, fallback) {
  console.error('Passkey operation failed:', error);
  return res.status(400).json({ success: false, message: fallback });
}

router.get('/credentials', authRequired, async (req, res) => {
  try {
    const result = await query(
      `SELECT credential_id AS id, device_name AS "deviceName", created_at AS "createdAt",
              last_used_at AS "lastUsedAt", device_type AS "deviceType", backed_up AS "backedUp"
       FROM user_passkeys WHERE user_id=$1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    return res.json({ success: true, passkeys: result.rows });
  } catch (error) { return fail(res, error, 'Could not load passkeys.'); }
});

router.post('/registration-options', authRequired, async (req, res) => {
  try {
    const user = req.user;
    const existing = await query('SELECT credential_id,transports FROM user_passkeys WHERE user_id=$1', [user.id]);
    const options = await generateRegistrationOptions({
      rpName: RP_NAME, rpID: RP_ID,
      userID: new Uint8Array(Buffer.from(String(user.id), 'utf8')),
      userName: user.email,
      userDisplayName: String(user.full_name || user.email || 'AMG customer').slice(0, 64),
      attestationType: 'none',
      excludeCredentials: existing.rows.map(row => ({ id: row.credential_id, transports: row.transports || [] })),
      authenticatorSelection: {
        authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required',
      },
      timeout: 60000,
    });
    const challengeId = await saveChallenge(user.id, 'registration', options.challenge);
    return res.json({ success: true, options, challengeId });
  } catch (error) { return fail(res, error, 'Could not start biometric setup.'); }
});

router.post('/registration-verify', authRequired, async (req, res) => {
  try {
    const { challengeId, response, deviceName } = req.body || {};
    if (!challengeId || !response) return res.status(400).json({ success: false, message: 'Missing passkey registration response.' });
    const expectedChallenge = await consumeChallenge(challengeId, req.user.id, 'registration');
    if (!expectedChallenge) return res.status(400).json({ success: false, message: 'Passkey setup expired. Please try again.' });
    const verification = await verifyRegistrationResponse({
      response, expectedChallenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true,
    });
    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json({ success: false, message: 'Your device could not verify this passkey.' });
    }
    const info = verification.registrationInfo;
    const credential = info.credential;
    const inserted = await query(
      `INSERT INTO user_passkeys
       (credential_id,user_id,public_key,counter,transports,device_type,backed_up,device_name)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)
       ON CONFLICT (credential_id) DO NOTHING RETURNING credential_id`,
      [
        credential.id, req.user.id, Buffer.from(credential.publicKey), credential.counter,
        JSON.stringify(credential.transports || []), info.credentialDeviceType || null,
        !!info.credentialBackedUp, String(deviceName || 'This device').trim().slice(0, 60) || 'This device',
      ]
    );
    if (!inserted.rows.length) {
      return res.status(409).json({ success: false, message: 'This passkey is already registered to an AMG account.' });
    }
    const count = await query('SELECT COUNT(*)::int AS count FROM user_passkeys WHERE user_id=$1', [req.user.id]);
    return res.json({ success: true, verified: true, count: count.rows[0].count });
  } catch (error) { return fail(res, error, 'Could not save your passkey.'); }
});

router.post('/authentication-options', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Enter your AMG account email address first.' });
    }
    const users = await query(
      'SELECT id FROM users WHERE LOWER(email)=$1 AND COALESCE(blocked,false)=false LIMIT 1', [email]
    );
    if (!users.rows.length) return res.status(401).json({ success: false, message: 'No passkey-enabled account was found for that email.' });
    const userId = users.rows[0].id;
    const credentials = await query('SELECT credential_id,transports FROM user_passkeys WHERE user_id=$1', [userId]);
    if (!credentials.rows.length) return res.status(404).json({ success: false, message: 'Biometric login has not been set up for this account yet.' });
    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      allowCredentials: credentials.rows.map(row => ({ id: row.credential_id, transports: row.transports || [] })),
      userVerification: 'required', timeout: 60000,
    });
    const challengeId = await saveChallenge(userId, 'authentication', options.challenge);
    return res.json({ success: true, options, challengeId });
  } catch (error) { return fail(res, error, 'Could not start biometric login.'); }
});

router.post('/authentication-verify', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const { challengeId, response, rememberMe = false } = req.body || {};
    if (!email || !challengeId || !response?.id) return res.status(400).json({ success: false, message: 'Incomplete biometric login response.' });
    const users = await query(
      `SELECT id,full_name,email,phone,amg_id,balance,total_deposits,total_spent,role,blocked,agent_tier
       FROM users WHERE LOWER(email)=$1 LIMIT 1`, [email]
    );
    if (!users.rows.length || users.rows[0].blocked) return res.status(401).json({ success: false, message: 'Biometric sign-in could not be verified.' });
    const user = users.rows[0];
    const expectedChallenge = await consumeChallenge(challengeId, user.id, 'authentication');
    if (!expectedChallenge) return res.status(400).json({ success: false, message: 'Biometric sign-in expired. Please try again.' });
    const found = await query(
      'SELECT credential_id,public_key,counter,transports FROM user_passkeys WHERE user_id=$1 AND credential_id=$2 LIMIT 1',
      [user.id, response.id]
    );
    if (!found.rows.length) return res.status(401).json({ success: false, message: 'This device is not registered for this account.' });
    const row = found.rows[0];
    const verification = await verifyAuthenticationResponse({
      response, expectedChallenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID,
      requireUserVerification: true,
      credential: {
        id: row.credential_id, publicKey: new Uint8Array(row.public_key),
        counter: Number(row.counter), transports: row.transports || [],
      },
    });
    if (!verification.verified) return res.status(401).json({ success: false, message: 'Biometric sign-in could not be verified.' });
    await query(
      'UPDATE user_passkeys SET counter=$1,last_used_at=NOW() WHERE credential_id=$2 AND user_id=$3',
      [verification.authenticationInfo.newCounter, row.credential_id, user.id]
    );
    const keepSignedIn = rememberMe === true;
    const token = signToken(user, { rememberMe: keepSignedIn });
    setAuthCookie(res, token, keepSignedIn);
    void sendLoginSecurityAlert(user, req, 'Passkey / biometric').catch(() => {});
    return res.json({ success: true, token, user: publicUser(user) });
  } catch (error) { return fail(res, error, 'Biometric sign-in failed. Please use your password instead.'); }
});

router.delete('/credentials/:credentialId', authRequired, async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM user_passkeys WHERE credential_id=$1 AND user_id=$2 RETURNING credential_id',
      [req.params.credentialId, req.user.id]
    );
    if (!result.rows.length) return res.status(404).json({ success: false, message: 'Passkey not found on this account.' });
    return res.json({ success: true, message: 'Passkey removed from this AMG account.' });
  } catch (error) { return fail(res, error, 'Could not remove this passkey.'); }
});

export default router;
