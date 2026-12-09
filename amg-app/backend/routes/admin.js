// backend/routes/admin.js
// Admin-only routes. Normal users get 401. Admin never sees passwords, only resets them.
import express from 'express';
import { query, initDB } from '../lib/db.js';
import { authRequired, hashPassword } from '../lib/auth.js';

const router = express.Router();

// Middleware: must be logged in + role === 'admin'
async function adminRequired(req, res, next){
  await initDB();
  try{
    const r = await query('SELECT id, role, blocked FROM users WHERE id = $1', [req.user.id]);
    if(r.rows.length === 0) return res.status(401).json({ error: 'User not found' });
    if(r.rows[0].blocked) return res.status(403).json({ error: 'Account blocked' });
    if(r.rows[0].role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    next();
  }catch(e){
    console.error('Admin check:', e.message);
    res.status(500).json({ error: 'Admin check failed' });
  }
}

// Helper: auto tier from sales
function tierFromSales(sales){
  const s = Number(sales || 0);
  if(s >= 10000) return 'diamond';
  if(s >= 1000) return 'gold';
  return 'bronze';
}

// GET /api/admin/stats
router.get('/stats', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const users = await query('SELECT COUNT(*)::int AS c FROM users');
    const admins = await query("SELECT COUNT(*)::int AS c FROM users WHERE role = 'admin'");
    const blocked = await query('SELECT COUNT(*)::int AS c FROM users WHERE blocked = true');
    const wallet = await query('SELECT COALESCE(SUM(balance),0)::float AS total FROM users');
    const txns = await query('SELECT COUNT(*)::int AS c FROM transactions');
    const deposits = await query("SELECT COALESCE(SUM(amount),0)::float AS s FROM transactions WHERE type = 'deposit' AND status IN ('completed','success')");
    const spent = await query("SELECT COALESCE(SUM(amount),0)::float AS s FROM transactions WHERE type IN ('purchase','withdrawal','airtime','data','payment') AND status IN ('completed','success')");
    const pendingW = await query("SELECT COUNT(*)::int AS c FROM transactions WHERE type = 'withdrawal' AND status = 'pending'");

    res.json({
      success: true,
      stats: {
        totalUsers: users.rows[0].c,
        totalAdmins: admins.rows[0].c,
        blockedUsers: blocked.rows[0].c,
        totalWalletBalance: wallet.rows[0].total,
        totalTransactions: txns.rows[0].c,
        totalDeposits: deposits.rows[0].s,
        totalSpent: spent.rows[0].s,
        pendingWithdrawals: pendingW.rows[0].c
      }
    });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Failed to load stats' }); }
});

// === ADMIN V2 - DASHBOARD ===
router.get('/dashboard', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const me = await query('SELECT balance, full_name FROM users WHERE id = $1', [req.user.id]);
    const users = await query('SELECT COUNT(*)::int AS c FROM users');
    const sales = await query("SELECT COALESCE(SUM(amount),0)::float AS s FROM transactions WHERE status IN ('completed','success')");
    const recent = await query(`
      SELECT t.*, u.full_name, u.email FROM transactions t
      LEFT JOIN users u ON u.id = t.user_id
      ORDER BY t.created_at DESC LIMIT 10
    `);
    const top = await query(`
      SELECT type, COALESCE(description, title, type) AS name, COUNT(*)::int AS count, COALESCE(SUM(amount),0)::float AS total
      FROM transactions GROUP BY type, COALESCE(description, title, type)
      ORDER BY count DESC LIMIT 5
    `);
    const agents = await query(`
      SELECT id, full_name, email, phone, amg_id, balance, total_sales, agent_tier, role, blocked, created_at
      FROM users ORDER BY total_sales DESC NULLS LAST LIMIT 50
    `);
    const agentsWithTier = agents.rows.map(a => ({
      id: a.id, fullName: a.full_name, email: a.email, phone: a.phone, amgId: a.amg_id,
      balance: Number(a.balance || 0), totalSales: Number(a.total_sales || 0),
      tier: tierFromSales(a.total_sales), storedTier: a.agent_tier,
      role: a.role, blocked: a.blocked, createdAt: a.created_at
    }));
    res.json({
      success: true,
      greeting: me.rows[0]?.full_name || 'Admin',
      adminBalance: Number(me.rows[0]?.balance || 0),
      totalUsers: users.rows[0].c,
      totalSales: sales.rows[0].s,
      recentOrders: recent.rows,
      topProducts: top.rows,
      agents: agentsWithTier
    });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Dashboard failed' }); }
});

// === ADMIN V2 - PRICES ===
router.get('/prices', authRequired, adminRequired, async (req, res) => {
  await initDB();
  const r = await query('SELECT * FROM service_prices ORDER BY service, bundle_name');
  res.json({ success: true, prices: r.rows });
});

router.post('/prices', authRequired, adminRequired, async (req, res) => {
  await initDB();
  const { id, agentPrice, quickPrice } = req.body;
  if(!id) return res.status(400).json({ error: 'id required' });
  await query('UPDATE service_prices SET agent_price = $1, quick_price = $2, updated_at = NOW() WHERE id = $3', [Number(agentPrice || 0), Number(quickPrice || 0), id]);
  res.json({ success: true, message: 'Price updated' });
});

// GET /api/admin/users?search=...
router.get('/users', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const search = (req.query.search || '').trim();
    let rows;
    if(search){
      rows = await query(
        `SELECT id, full_name, email, phone, amg_id, balance, role, blocked, created_at
         FROM users
         WHERE email ILIKE $1 OR full_name ILIKE $1 OR phone ILIKE $1 OR amg_id ILIKE $1
         ORDER BY created_at DESC LIMIT 100`,
        [`%${search}%`]
      );
    } else {
      rows = await query(
        `SELECT id, full_name, email, phone, amg_id, balance, role, blocked, created_at
         FROM users ORDER BY created_at DESC LIMIT 100`
      );
    }
    const users = rows.rows.map(u => ({
      id: u.id,
      fullName: u.full_name,
      email: u.email,
      phone: u.phone,
      amgId: u.amg_id,
      balance: Number(u.balance || 0),
      role: u.role,
      blocked: u.blocked,
      createdAt: u.created_at
    }));
    res.json({ success: true, users });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Failed to load users' }); }
});

// GET /api/admin/transactions?limit=100&status=pending
router.get('/transactions', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const limit = Math.min(parseInt(req.query.limit || 100), 200);
    const status = (req.query.status || '').trim();
    let rows;
    if(status){
      rows = await query(
        `SELECT t.*, u.full_name, u.email, u.amg_id FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.status = $1 ORDER BY t.created_at DESC LIMIT $2`,
        [status, limit]
      );
    } else {
      rows = await query(
        `SELECT t.*, u.full_name, u.email, u.amg_id FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         ORDER BY t.created_at DESC LIMIT $1`,
        [limit]
      );
    }
    res.json({ success: true, transactions: rows.rows });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Failed to load transactions' }); }
});

// POST /api/admin/withdraw/:id/approve
router.post('/withdraw/:id/approve', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const r = await query("SELECT * FROM transactions WHERE id = $1 AND type = 'withdrawal'", [req.params.id]);
    if(r.rows.length === 0) return res.status(404).json({ error: 'Withdrawal not found' });
    if(r.rows[0].status !== 'pending') return res.status(400).json({ error: 'Already processed: ' + r.rows[0].status });
    await query("UPDATE transactions SET status = 'completed' WHERE id = $1", [req.params.id]);
    res.json({ success: true, message: 'Withdrawal approved' });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Approve failed' }); }
});

// POST /api/admin/withdraw/:id/reject
router.post('/withdraw/:id/reject', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const r = await query("SELECT * FROM transactions WHERE id = $1 AND type = 'withdrawal'", [req.params.id]);
    if(r.rows.length === 0) return res.status(404).json({ error: 'Withdrawal not found' });
    const txn = r.rows[0];
    if(txn.status !== 'pending') return res.status(400).json({ error: 'Already processed: ' + txn.status });
    await query("UPDATE transactions SET status = 'rejected' WHERE id = $1", [req.params.id]);
    await query('UPDATE users SET balance = balance + $1 WHERE id = $2', [Number(txn.amount || 0), txn.user_id]);
    res.json({ success: true, message: 'Withdrawal rejected + refunded' });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Reject failed' }); }
});

// POST /api/admin/users/:id/block - Suspend
router.post('/users/:id/block', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    if(String(req.params.id) === String(req.user.id)) return res.status(400).json({ error: 'Cannot block yourself' });
    await query('UPDATE users SET blocked = true WHERE id = $1', [req.params.id]);
    res.json({ success: true, message: 'User suspended' });
  }catch(e){ res.status(500).json({ error: 'Block failed' }); }
});

// POST /api/admin/users/:id/unblock
router.post('/users/:id/unblock', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    await query('UPDATE users SET blocked = false WHERE id = $1', [req.params.id]);
    res.json({ success: true, message: 'User unsuspended' });
  }catch(e){ res.status(500).json({ error: 'Unblock failed' }); }
});

// POST /api/admin/users/:id/reset-password
router.post('/users/:id/reset-password', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const { newPassword } = req.body;
    if(!newPassword || newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
    const r = await query('SELECT id, email, role FROM users WHERE id = $1', [req.params.id]);
    if(r.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    if(r.rows[0].role === 'admin' && String(r.rows[0].id) !== String(req.user.id)) {
      return res.status(403).json({ error: 'Cannot reset another admin password' });
    }
    const hashed = hashPassword(newPassword);
    await query('UPDATE users SET password = $1 WHERE id = $2', [hashed, req.params.id]);
    res.json({ success: true, message: `Password reset for ${r.rows[0].email}. Tell user new password: ${newPassword}` });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Reset failed' }); }
});

// === ADMIN V2 - ADJUST BALANCE ===
router.post('/users/:id/adjust-balance', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const { amount, type, reason } = req.body;
    const amt = Number(amount || 0);
    if(!amt || amt <= 0) return res.status(400).json({ error: 'Amount must be > 0' });
    const delta = type === 'subtract' ? -amt : amt;
    await query('UPDATE users SET balance = balance + $1 WHERE id = $2', [delta, req.params.id]);
    await query(`INSERT INTO transactions (id, user_id, type, title, amount, status) VALUES ($1,$2,$3,$4,$5,'completed')`,
      ['adj-' + Date.now(), req.params.id, 'adjustment', reason || 'Admin adjustment', delta]);
    res.json({ success: true, message: `Balance ${type === 'subtract' ? 'reduced' : 'added'} by GH₵${amt.toFixed(2)}` });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Adjust failed' }); }
});

// === ADMIN V2 - PROMOTE AGENT ===
router.post('/users/:id/promote', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    const { tier } = req.body;
    if(!['bronze','gold','diamond'].includes(tier)) return res.status(400).json({ error: 'Invalid tier' });
    await query('UPDATE users SET agent_tier = $1 WHERE id = $2', [tier, req.params.id]);
    res.json({ success: true, message: `Promoted to ${tier}` });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Promote failed' }); }
});

// === ADMIN V2 - DELETE USER ===
router.delete('/users/:id', authRequired, adminRequired, async (req, res) => {
  await initDB();
  try{
    if(String(req.params.id) === String(req.user.id)) return res.status(400).json({ error: 'Cannot delete yourself' });
    const r = await query('SELECT role FROM users WHERE id = $1', [req.params.id]);
    if(r.rows[0]?.role === 'admin') return res.status(403).json({ error: 'Cannot delete admin' });
    await query('DELETE FROM transactions WHERE user_id = $1', [req.params.id]);
    await query('DELETE FROM pending_payments WHERE user_id = $1', [req.params.id]);
    await query('DELETE FROM users WHERE id = $1', [req.params.id]);
    res.json({ success: true, message: 'User deleted' });
  }catch(e){ console.error(e.message); res.status(500).json({ error: 'Delete failed' }); }
});

export default router;