// backend/lib/db.js - SQLite via JSON file (zero setup, works on Render)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'amg-db.json');

let db = { users: [], wallets: [], transactions: [], pendingPayments: [] };
if (fs.existsSync(DB_PATH)) {
  try { db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); } catch {}
}
function save() { fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }

export function findUserByEmail(email) {
  return db.users.find(u => u.email.toLowerCase() === email.toLowerCase());
}
export function findUserById(id) { return db.users.find(u => u.id === id); }
export function createUser(user) { db.users.push(user); save(); return user; }
export function updateUser(id, patch) {
  const u = findUserById(id); if (!u) return null;
  Object.assign(u, patch); save(); return u;
}
export function getWallet(userId) {
  let w = db.wallets.find(w => w.userId === userId);
  if (!w) { w = { userId, balance: 0, totalDeposits: 0, totalSpent: 0 }; db.wallets.push(w); save(); }
  return w;
}
export function updateWallet(userId, patch) {
  const w = getWallet(userId); Object.assign(w, patch); save(); return w;
}
export function addTransaction(tx) { db.transactions.push(tx); save(); return tx; }
export function getTransactions(userId) {
  return db.transactions.filter(t => t.userId === userId).sort((a,b) => b.createdAt - a.createdAt);
}
export function savePendingPayment(p) { db.pendingPayments.push(p); save(); return p; }
export function findPendingByRef(ref) { return db.pendingPayments.find(p => p.reference === ref); }
export function markPendingDone(ref) {
  const p = findPendingByRef(ref); if (p) { p.status = 'done'; save(); } return p;
}
export const _db = db;