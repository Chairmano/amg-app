import express from 'express';
import { authRequired } from '../lib/auth.js';
import { query, withTransaction } from '../lib/db.js';

const router = express.Router();
let schemaReady = false;
let schemaPromise = null;

async function ensureSchema() {
  if (schemaReady) return;
  if (schemaPromise) return schemaPromise;
  schemaPromise = (async () => {
    await query(`
      CREATE TABLE IF NOT EXISTS referral_program_settings (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        enabled BOOLEAN NOT NULL DEFAULT true,
        profit_allocation_percent NUMERIC(5,2) NOT NULL DEFAULT 3.00
          CHECK (profit_allocation_percent >= 0 AND profit_allocation_percent <= 100),
        reward_network TEXT NOT NULL DEFAULT 'MTN',
        reward_data_gb NUMERIC(8,2) NOT NULL DEFAULT 1.00
          CHECK (reward_data_gb > 0),
        monthly_scratch_card_limit INTEGER NOT NULL DEFAULT 10
          CHECK (monthly_scratch_card_limit >= 0),
        referral_active_days INTEGER NOT NULL DEFAULT 90
          CHECK (referral_active_days >= 1),
        updated_by TEXT REFERENCES users(id),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await query(`
      INSERT INTO referral_program_settings (id, profit_allocation_percent)
      VALUES (1, 3.00)
      ON CONFLICT (id) DO NOTHING
    `);
    await query(`
      CREATE TABLE IF NOT EXISTS referral_settings_audit (
        id BIGSERIAL PRIMARY KEY,
        admin_user_id TEXT REFERENCES users(id),
        previous_settings JSONB NOT NULL,
        new_settings JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    schemaReady = true;
  })();
  try { await schemaPromise; }
  catch (error) { schemaPromise = null; throw error; }
}

async function adminRequired(req, res, next) {
  try {
    await ensureSchema();
    const result = await query(
      'SELECT role, blocked FROM users WHERE id = $1 LIMIT 1',
      [req.user.id]
    );
    if (!result.rows.length || result.rows[0].blocked) {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    if (result.rows[0].role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }
    return next();
  } catch (error) {
    console.error('Referral admin authorization failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not verify admin access.' });
  }
}

router.get('/admin/settings', authRequired, adminRequired, async (req, res) => {
  try {
    const result = await query(
      `SELECT enabled, profit_allocation_percent, reward_network, reward_data_gb,
              monthly_scratch_card_limit, referral_active_days, updated_at
       FROM referral_program_settings WHERE id = 1`
    );
    return res.json({ success: true, settings: result.rows[0] || null });
  } catch (error) {
    console.error('Load referral settings:', error.message);
    return res.status(500).json({ success: false, message: 'Could not load referral settings.' });
  }
});

router.patch('/admin/settings', authRequired, adminRequired, async (req, res) => {
  try {
    const body = req.body || {};
    const percent = Number(body.profitAllocationPercent);
    const rewardGb = Number(body.rewardDataGb);
    const monthlyLimit = Number(body.monthlyScratchCardLimit);
    const activeDays = Number(body.referralActiveDays);
    const enabled = body.enabled;

    if (!Number.isFinite(percent) || percent < 0 || percent > 100 ||
        !Number.isFinite(rewardGb) || rewardGb <= 0 ||
        !Number.isInteger(monthlyLimit) || monthlyLimit < 0 || monthlyLimit > 1000 ||
        !Number.isInteger(activeDays) || activeDays < 1 || activeDays > 3650 ||
        typeof enabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Enter valid referral programme settings.' });
    }

    const updated = await withTransaction(async client => {
      const previous = await client.query(
        'SELECT * FROM referral_program_settings WHERE id = 1 FOR UPDATE'
      );
      const next = await client.query(
        `UPDATE referral_program_settings
         SET enabled = $1, profit_allocation_percent = $2, reward_data_gb = $3,
             monthly_scratch_card_limit = $4, referral_active_days = $5,
             updated_by = $6, updated_at = NOW()
         WHERE id = 1
         RETURNING enabled, profit_allocation_percent, reward_network, reward_data_gb,
                   monthly_scratch_card_limit, referral_active_days, updated_at`,
        [enabled, percent, rewardGb, monthlyLimit, activeDays, req.user.id]
      );
      await client.query(
        `INSERT INTO referral_settings_audit (admin_user_id, previous_settings, new_settings)
         VALUES ($1, $2::jsonb, $3::jsonb)`,
        [req.user.id, JSON.stringify(previous.rows[0] || {}), JSON.stringify(next.rows[0])]
      );
      return next.rows[0];
    });

    return res.json({ success: true, message: 'Referral settings saved.', settings: updated });
  } catch (error) {
    console.error('Save referral settings:', error.message);
    return res.status(500).json({ success: false, message: 'Could not save referral settings.' });
  }
});

export default router;
