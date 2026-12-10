// PUT /api/profile/password - FIXES 404 on Change Password
router.put('/password', authRequired, async (req, res) => {
  await initDB();
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Fill all fields' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  try {
    const r = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'User not found' });
    const { checkPassword, hashPassword } = await import('../lib/auth.js');
    if (!checkPassword(currentPassword, r.rows[0].password)) return res.status(401).json({ error: 'Current password is wrong' });
    await query('UPDATE users SET password = $1 WHERE id = $2', [hashPassword(newPassword), req.user.id]);
    res.json({ success: true, message: 'Password changed' });
  } catch (e) { res.status(500).json({ error: 'Failed to change password' }); }
});