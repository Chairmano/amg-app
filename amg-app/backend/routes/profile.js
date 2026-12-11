
import express from 'express';
import { authRequired, checkPassword, hashPassword } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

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

    const result = await query(
      `SELECT id, full_name, email, phone, amg_id,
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

    const { fullName, phone } = req.body;

    if (!fullName || !String(fullName).trim()) {
      return res.status(400).json({ error: 'Full name is required' });
    }

    const cleanPhone = String(phone || '').trim();

    if (cleanPhone.replace(/\D/g, '').length < 9) {
      return res.status(400).json({ error: 'Enter a valid phone number' });
    }

    const result = await query(
      `UPDATE users
       SET full_name = $1, phone = $2
       WHERE id = $3
       RETURNING id, full_name, email, phone, amg_id,
                 balance, total_deposits, total_spent,
                 created_at, role`,
      [String(fullName).trim(), cleanPhone, req.user.id]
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
