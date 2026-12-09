// backend/lib/auth.js
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

export async function hashPassword(pw) { return bcrypt.hash(pw, 10); }
export async function checkPassword(pw, hash) { return bcrypt.compare(pw, hash); }
export function makeToken(user) {
  return jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '30d' });
}
export function authMiddleware(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Login required' });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { return res.status(401).json({ error: 'Invalid token, login again' }); }
}
export function safeUser(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u; return rest;
}
