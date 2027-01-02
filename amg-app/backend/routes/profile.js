
import express from 'express';
import crypto from 'node:crypto';
import { authRequired, checkPassword, hashPassword } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

const PAYMENT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makePaymentCode() {
  const bytes = crypto.randomBytes(8);
  let suffix = '';
  for (const byte of bytes) suffix += PAYMENT_CODE_ALPHABET[byte % PAYMENT_CODE_ALPHABET.length];
  return `AMG${suffix}`;
}

async function ensurePaymentCode(userId) {
  const existing = await query('SELECT payment_code FROM users WHERE id = $1', [userId]);
  if (existing.rows[0]?.payment_code) return existing.rows[0].payment_code;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = makePaymentCode();
    try {
      const updated = await query(
        `UPDATE users SET payment_code = $1
         WHERE id = $2 AND (payment_code IS NULL OR payment_code = '')
         RETURNING payment_code`,
        [code, userId]
      );
      if (updated.rows[0]?.payment_code) return updated.rows[0].payment_code;
      const raced = await query('SELECT payment_code FROM users WHERE id = $1', [userId]);
      if (raced.rows[0]?.payment_code) return raced.rows[0].payment_code;
    } catch (error) {
      if (error.code !== '23505') throw error;
    }
  }

  throw new Error('Could not assign a unique AMG payment code.');
}

function normalizeProfilePictureUrl(value) {
  const clean = String(value || '').trim();
  if (!clean) return null;
  if (clean.length > 1000) throw new Error('Profile picture URL is too long.');
  let parsed;
  try { parsed = new URL(clean); } catch { throw new Error('Enter a valid profile picture URL.'); }
  if (parsed.protocol !== 'https:') throw new Error('Profile pictures must use a secure HTTPS URL.');
  return parsed.toString();
}


// Only expose safe account information.
function publicProfile(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone || '',
    amgId: row.amg_id || '',
    amg_id: row.amg_id || '',
    profilePictureUrl: row.profile_picture_url || '',
    paymentCode: row.payment_code || '',
    agentTier: row.agent_tier || 'bronze',
    agent_tier: row.agent_tier || 'bronze',
    balance: Number(row.balance || 0),
    totalDeposits: Number(row.total_deposits || 0),
    totalSpent: Number(row.total_spent || 0),
    createdAt: row.created_at,
    role: row.role || 'user'
  };
}

// GET /api/profile/me
router.get('/me', authRequired, async (req, res) => {
  try {
    await initDB();
    await ensurePaymentCode(req.user.id);

    const result = await query(
      `SELECT id, full_name, email, phone, amg_id, profile_picture_url, payment_code, agent_tier,
              balance, total_deposits, total_spent,
              created_at, role
       FROM users WHERE id = $1`,
      [req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      success: true,
      user: publicProfile(result.rows[0])
    });
  } catch (error) {
    console.error('Profile get error:', error.message);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// PUT /api/profile/me
// Update name and phone. Email and account role cannot be changed here.
router.put('/me', authRequired, async (req, res) => {
  try {
    await initDB();

    const { fullName, phone, profilePictureUrl } = req.body || {};

    if (!fullName || !String(fullName).trim()) {
      return res.status(400).json({ error: 'Full name is required' });
    }

    const cleanPhone = String(phone || '').trim();

    if (cleanPhone.replace(/\D/g, '').length < 9) {
      return res.status(400).json({ error: 'Enter a valid phone number' });
    }

    let cleanProfilePictureUrl;
    try {
      cleanProfilePictureUrl = normalizeProfilePictureUrl(profilePictureUrl);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    await ensurePaymentCode(req.user.id);
    const result = await query(
      `UPDATE users
       SET full_name = $1, phone = $2, profile_picture_url = $3
       WHERE id = $4
       RETURNING id, full_name, email, phone, amg_id, profile_picture_url, payment_code, agent_tier,
                 balance, total_deposits, total_spent,
                 created_at, role`,
      [String(fullName).trim(), cleanPhone, cleanProfilePictureUrl, req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user: publicProfile(result.rows[0])
    });
  } catch (error) {
    console.error('Profile update error:', error.message);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// PUT /api/profile/password
router.put('/password', authRequired, async (req, res) => {
  try {
    await initDB();

    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Fill all fields' });
    }

    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({
        error: 'New password must be at least 8 characters'
      });
    }

    const result = await query(
      'SELECT password FROM users WHERE id = $1',
      [req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: 'User not found' });
    }

    const passwordMatches = await checkPassword(
      currentPassword,
      result.rows[0].password
    );

    if (!passwordMatches) {
      return res.status(401).json({
        error: 'Current password is incorrect'
      });
    }

    const newHash = await hashPassword(newPassword);

    await query(
      'UPDATE users SET password = $1 WHERE id = $2',
      [newHash, req.user.id]
    );

    res.json({
      success: true,
      message: 'Password changed successfully. Please sign in again.'
    });
  } catch (error) {
    console.error('Password change error:', error.message);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

export default router;
