// backend/routes/profile.js
import express from 'express';
import { findUserById, getWallet } from '../lib/db.js';
import { authMiddleware, safeUser } from '../lib/auth.js';
const router = express.Router();
router.get('/me', authMiddleware, (req, res) => {
  const user = findUserById(req.user.id);
  const w = getWallet(req.user.id);
  res.json({ ...safeUser(user), balance: w.balance });
});
export default router;