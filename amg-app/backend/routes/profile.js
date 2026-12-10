// backend/routes/profile.js - FIXED
// Jobs: view + update profile + change password
import express from 'express';
import { authRequired, safeUser } from '../lib/auth.js';
import { query, initDB } from '../lib/db.js';

const router = express.Router();

// GET /api/profile/me
router.get('/me', authRequired, async (req, res) => {
  await initDB();
  try {
    const result = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const row = result.rows[0];
    res.json({
      success: true,
      user: safeUser({
        id: row.id,
        fullName: row.full_name,
        email: row.email,
        phone: row.phone,
        amgId: row.amg_id,
        balance: row.balance,
        totalDeposits: row.total_deposits,
        totalSpent: row.total_spent,
        createdAt: row.created_at,
      }),
    });
  } catch (e) {
    console.error('Profile get error:', e.message);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// PUT /api/profile/me
// Update name and phone only. Email never changes.
router.put('/me', authRequired, async (req, res) => {
  await initDB();
  const { fullName, phone } = req.body;
  if (!fullName || !String(fullName).trim()) return res.status(400).json({ error: 'Full name is required' });
  if (!phone || String(phone).length < 9) return res.status(400).json({ error: 'Enter a valid phone number' });
  try {
    const result = await query(
      'UPDATE users SET full_name = $1, phone = $2 WHERE id = $3 RETURNING *',
      [String(fullName).trim(), String(phone).trim(), req.user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const row = result.rows[0];
    res.json({
      success: true,
      message: 'Profile updated',
      user: safeUser({
        id: row.id,
        fullName: row.full_name,
        email: row.email,
        phone: row.phone,
        amgId: row.amg_id,
        balance: row.balance,
        totalDeposits: row.total_deposits,
        totalSpent: row.total_spent,
        createdAt: row.created_at,
      }),
    });
  } catch (e) {
    console.error('Profile update error:', e.message);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// PUT /api/profile/password - NEW - FIXES 404 on Change Password
// profile.html calls this, but old file did not have it at all
router.put('/password', authRequired, async (req, res) => {
  await initDB();
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Fill all fields' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  try {
    const r = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'User not found' });
    const { checkPassword, hashPassword } = await import('../lib/auth.js');
    if (!checkPassword(currentPassword, r.rows[0].password)) {
      return res.status(401).json({ error: 'Current password is wrong' });
    }
    await query('UPDATE users SET password = $1 WHERE id = $2', [hashPassword(newPassword), req.user.id]);
    res.json({ success: true, message: 'Password changed' });
  } catch (e) {
    console.error('Password change error:', e.message);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

export default router;