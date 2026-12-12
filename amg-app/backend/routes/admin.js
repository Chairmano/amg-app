
// backend/routes/admin.js
// Admin-only routes.
// Withdrawals require admin approval and Paystack confirmation.

import express from 'express';
import crypto from 'crypto';

import {
  query,
  initDB,
  withTransaction
} from '../lib/db.js';

import {
  authRequired,
  hashPassword
} from '../lib/auth.js';

import {
  paystackCreateMomoRecipient,
  paystackTransfer,
  paystackVerifyTransfer,
  paystackFinalizeTransfer
} from '../lib/paystack.js';

const router = express.Router();

// --------------------------------------------------
// ADMIN AUTHENTICATION
// --------------------------------------------------

async function adminRequired(req, res, next) {
  try {
    await initDB();

    const result = await query(
      'SELECT id, role, blocked FROM users WHERE id = $1',
      [req.user.id]
    );

    if (!result.rows.length) {
      return res.status(401).json({ error: 'User not found' });
    }

    if (result.rows[0].blocked) {
      return res.status(403).json({ error: 'Account blocked' });
    }

    if (result.rows[0].role !== 'admin') {
      return res.status(403).json({ error: 'Admin only' });
    }

    next();

  } catch (error) {
    console.error('Admin check:', error.message);

    return res.status(500).json({
      error: 'Admin check failed'
    });
  }
}

router.use(authRequired, adminRequired);

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function tierFromSales(sales) {
  const amount = Number(sales || 0);

  if (amount >= 10000) return 'diamond';
  if (amount >= 1000) return 'gold';

  return 'bronze';
}

function isWithdrawal(transaction) {
  return ['withdraw', 'withdrawal'].includes(
    String(transaction.type || '').toLowerCase()
  );
}

function extractPhone(subtitle) {
  return String(subtitle || '')
    .replace(/^To\s+/i, '')
    .trim()
    .replace(/[\s-]/g, '');
}

function normalizePaystackStatus(status) {
  return String(status || 'pending').toLowerCase();
}

function isFailedPayout(status) {
  return [
    'failed',
    'reversed',
    'abandoned',
    'blocked',
    'rejected'
  ].includes(status);
}

// --------------------------------------------------
// STATS
// --------------------------------------------------

router.get('/stats', async (req, res) => {
  try {
    const users = await query(
      'SELECT COUNT(*)::int AS c FROM users'
    );

    const admins = await query(
      "SELECT COUNT(*)::int AS c FROM users WHERE role = 'admin'"
    );

    const blocked = await query(
      'SELECT COUNT(*)::int AS c FROM users WHERE blocked = true'
    );

    const wallet = await query(
      'SELECT COALESCE(SUM(balance),0)::float AS total FROM users'
    );

    const txns = await query(
      'SELECT COUNT(*)::int AS c FROM transactions'
    );

    const deposits = await query(`
      SELECT COALESCE(SUM(amount),0)::float AS s
      FROM transactions
      WHERE type = 'deposit'
      AND status IN ('completed','success')
    `);

    const spent = await query(`
      SELECT COALESCE(SUM(ABS(amount)),0)::float AS s
      FROM transactions
      WHERE type IN (
        'purchase','withdraw','withdrawal',
        'airtime','data','payment'
      )
      AND status IN ('completed','success')
    `);

    const pendingW = await query(`
      SELECT COUNT(*)::int AS c
      FROM transactions
      WHERE type IN ('withdraw','withdrawal')
      AND status = 'pending'
    `);

    return res.json({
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

  } catch (error) {
    console.error('Admin stats:', error.message);

    return res.status(500).json({
      error: 'Failed to load stats'
    });
  }
});

// --------------------------------------------------
// DASHBOARD
// --------------------------------------------------

router.get('/dashboard', async (req, res) => {
  try {
    const me = await query(
      'SELECT balance, full_name FROM users WHERE id = $1',
      [req.user.id]
    );

    const users = await query(
      'SELECT COUNT(*)::int AS c FROM users'
    );

    const sales = await query(`
      SELECT COALESCE(SUM(amount),0)::float AS s
      FROM transactions
      WHERE status IN ('completed','success')
    `);

    const recent = await query(`
      SELECT t.*, u.full_name, u.email
      FROM transactions t
      LEFT JOIN users u ON u.id = t.user_id
      ORDER BY t.created_at DESC
      LIMIT 10
    `);

    const top = await query(`
      SELECT
        type,
        COALESCE(title, type) AS name,
        COUNT(*)::int AS count,
        COALESCE(SUM(amount),0)::float AS total
      FROM transactions
      GROUP BY type, COALESCE(title, type)
      ORDER BY count DESC
      LIMIT 5
    `);

    const agents = await query(`
      SELECT
        id, full_name, email, phone, amg_id,
        balance, total_sales, agent_tier,
        role, blocked, created_at
      FROM users
      ORDER BY total_sales DESC NULLS LAST
      LIMIT 50
    `);

    const agentsWithTier = agents.rows.map(a => ({
      id: a.id,
      fullName: a.full_name,
      email: a.email,
      phone: a.phone,
      amgId: a.amg_id,
      balance: Number(a.balance || 0),
      totalSales: Number(a.total_sales || 0),
      tier: tierFromSales(a.total_sales),
      storedTier: a.agent_tier,
      role: a.role,
      blocked: a.blocked,
      createdAt: a.created_at
    }));

    return res.json({
      success: true,
      greeting: me.rows[0]?.full_name || 'Admin',
      adminBalance: Number(me.rows[0]?.balance || 0),
      totalUsers: users.rows[0].c,
      totalSales: sales.rows[0].s,
      recentOrders: recent.rows,
      topProducts: top.rows,
      agents: agentsWithTier
    });

  } catch (error) {
    console.error('Dashboard:', error.message);

    return res.status(500).json({
      error: 'Dashboard failed'
    });
  }
});

// --------------------------------------------------
// PRICES
// --------------------------------------------------

router.get('/prices', async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM service_prices ORDER BY service, bundle_name'
    );

    return res.json({
      success: true,
      prices: result.rows
    });

  } catch (error) {
    console.error('Prices:', error.message);

    return res.status(500).json({
      error: 'Failed to load prices'
    });
  }
});

router.post('/prices', async (req, res) => {
  try {
    const { id, agentPrice, quickPrice } = req.body || {};

    if (!id) {
      return res.status(400).json({ error: 'id required' });
    }

    const agent = Number(agentPrice);
    const quick = Number(quickPrice);

    if (
      !Number.isFinite(agent) || agent < 0 ||
      !Number.isFinite(quick) || quick < 0
    ) {
      return res.status(400).json({
        error: 'Invalid price'
      });
    }

    await query(
      `UPDATE service_prices
       SET agent_price = $1,
           quick_price = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [agent, quick, id]
    );

    return res.json({
      success: true,
      message: 'Price updated'
    });

  } catch (error) {
    console.error('Update price:', error.message);

    return res.status(500).json({
      error: 'Price update failed'
    });
  }
});

// --------------------------------------------------
// USERS
// --------------------------------------------------

router.get('/users', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();

    let result;

    if (search) {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         WHERE email ILIKE $1
            OR full_name ILIKE $1
            OR phone ILIKE $1
            OR amg_id ILIKE $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [`%${search}%`]
      );
    } else {
      result = await query(
        `SELECT
          id, full_name, email, phone, amg_id,
          balance, role, blocked, created_at
         FROM users
         ORDER BY created_at DESC
         LIMIT 100`
      );
    }

    const users = result.rows.map(u => ({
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

    return res.json({ success: true, users });

  } catch (error) {
    console.error('Users:', error.message);

    return res.status(500).json({
      error: 'Failed to load users'
    });
  }
});

// --------------------------------------------------
// TRANSACTIONS
// --------------------------------------------------

router.get('/transactions', async (req, res) => {
  try {
    const requestedLimit = parseInt(req.query.limit || 100, 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 200)
      : 100;

    const status = String(req.query.status || '').trim();

    let result;

    if (status) {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.status = $1
         ORDER BY t.created_at DESC
         LIMIT $2`,
        [status, limit]
      );
    } else {
      result = await query(
        `SELECT
          t.*, u.full_name, u.email, u.amg_id
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         ORDER BY t.created_at DESC
         LIMIT $1`,
        [limit]
      );
    }

    return res.json({
      success: true,
      transactions: result.rows
    });

  } catch (error) {
    console.error('Transactions:', error.message);

    return res.status(500).json({
      error: 'Failed to load transactions'
    });
  }
});

// --------------------------------------------------
// WITHDRAWAL LIST
// --------------------------------------------------

router.get('/withdrawals', async (req, res) => {
  try {
    const result = await query(`
      SELECT
        t.*,
        u.full_name,
        u.email,
        u.phone AS customer_phone
      FROM transactions t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.type IN ('withdraw','withdrawal')
      ORDER BY t.created_at DESC
      LIMIT 200
    `);

    return res.json({
      success: true,
      withdrawals: result.rows
    });

  } catch (error) {
    console.error('Withdrawals:', error.message);

    return res.status(500).json({
      error: 'Failed to load withdrawals'
    });
  }
});

// --------------------------------------------------
// APPROVE WITHDRAWAL AND INITIATE PAYSTACK PAYOUT
// --------------------------------------------------

router.post('/withdraw/:id/approve', async (req, res) => {
  let withdrawal;

  try {
    withdrawal = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          t.*,
          u.full_name,
          u.email
         FROM transactions t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.id = $1
         AND t.type IN ('withdraw','withdrawal')
         FOR UPDATE OF t`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = result.rows[0];

      if (txn.status !== 'pending') {
        const error = new Error(
          `Withdrawal cannot be approved. Current status: ${txn.status}`
        );
        error.status = 400;
        throw error;
      }

      const phone = extractPhone(txn.subtitle);

      if (!phone || !txn.withdrawal_network) {
        const error = new Error(
          'This withdrawal has no saved Mobile Money network or valid destination number. Confirm the details before approving.'
        );
        error.status = 400;
        throw error;
      }

      const amount = Math.abs(Number(txn.amount));

      if (!Number.isFinite(amount) || amount <= 0) {
        const error = new Error('Invalid withdrawal amount');
        error.status = 400;
        throw error;
      }

      // Paystack references must be lowercase and within
      // the permitted reference length.
      const payoutReference =
        txn.payout_reference ||
        `amg-payout-${crypto.randomUUID()}`;

      await client.query(
        `UPDATE transactions
         SET status = 'processing',
             payout_reference = $1,
             processed_by = $2,
             processed_at = NOW(),
             admin_note = 'Admin approved. Paystack payout processing.'
         WHERE id = $3`,
        [payoutReference, req.user.id, txn.id]
      );

      return {
        ...txn,
        phone,
        amount,
        payout_reference: payoutReference
      };
    });

  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        success: false,
        error: error.message
      });
    }

    console.error('Withdrawal approval claim:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Could not approve withdrawal'
    });
  }

  // The withdrawal is now processing.
  // Never initiate another transfer automatically if the
  // external result becomes uncertain.

  try {
    const recipient = await paystackCreateMomoRecipient({
      name: withdrawal.full_name || 'AMG Customer',
      phone: withdrawal.phone,
      network: withdrawal.withdrawal_network,
      email: withdrawal.email
    });

    await query(
      `UPDATE transactions
       SET payout_recipient_code = $1
       WHERE id = $2
       AND status = 'processing'
       AND payout_reference = $3`,
      [
        recipient.recipientCode,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    const transfer = await paystackTransfer({
      amountGHS: withdrawal.amount,
      recipientCode: recipient.recipientCode,
      reference: withdrawal.payout_reference,
      reason: `AMG withdrawal ${withdrawal.reference}`
    });

    const transferStatus = normalizePaystackStatus(
      transfer.transferStatus
    );

    // Save the transfer code immediately. Paystack needs it
    // if this transfer requires OTP confirmation.
    if (transfer.transferCode) {
      await query(
        `UPDATE transactions
         SET payout_transfer_code = $1
         WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
        [
          transfer.transferCode,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );
    }

    if (transferStatus === 'otp') {
      await query(
        `UPDATE transactions
         SET admin_note = 'Paystack requires OTP confirmation. Enter the OTP in the admin portal.'
         WHERE id = $1
         AND status = 'processing'
         AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack requires OTP confirmation. Enter the OTP to continue.',
        status: 'otp_required',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (transferStatus === 'success') {
      await query(
        `UPDATE transactions
         SET status = 'completed',
             admin_note = 'Paystack confirmed successful payout.'
         WHERE id = $1
         AND status = 'processing'
         AND payout_reference = $2`,
        [withdrawal.id, withdrawal.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack confirmed the withdrawal payout.',
        status: 'completed',
        payoutReference: withdrawal.payout_reference
      });
    }

    if (isFailedPayout(transferStatus)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
         AND status = 'processing'
         AND payout_reference = $3`,
        [
          `Paystack transfer status: ${transferStatus}. Review before retrying or refunding.`,
          withdrawal.id,
          withdrawal.payout_reference
        ]
      );

      return res.status(502).json({
        success: false,
        message: `Paystack reports the payout as ${transferStatus}. Review the transfer before taking further action.`,
        status: 'payout_failed',
        payoutReference: withdrawal.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
       AND status = 'processing'
       AND payout_reference = $3`,
      [
        `Paystack transfer status: ${transferStatus}. Awaiting final confirmation.`,
        withdrawal.id,
        withdrawal.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'Payout submitted to Paystack. Awaiting final confirmation.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });

  } catch (error) {
    console.error('Paystack payout error:', error.message);

    // Keep processing. A timeout does not prove that Paystack
    // failed to receive the transfer request.
    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
       AND status = 'processing'
       AND payout_reference = $3`,
      [
        'Payout result is uncertain. Verify the existing Paystack reference before taking further action.',
        withdrawal.id,
        withdrawal.payout_reference
      ]
    ).catch(updateError => {
      console.error('Could not save payout note:', updateError.message);
    });

    return res.status(502).json({
      success: false,
      message: 'The payout result is uncertain. Do not approve again. Use Verify Payout to check Paystack.',
      status: 'processing',
      payoutReference: withdrawal.payout_reference
    });
  }
});

// --------------------------------------------------
// FINALIZE PAYSTACK OTP TRANSFER
// Admin-only because router authentication applies above.
// --------------------------------------------------

router.post('/withdraw/:id/finalize', async (req, res) => {
  const otp = String(req.body?.otp || '').trim();

  if (!/^\d{4,8}$/.test(otp)) {
    return res.status(400).json({
      success: false,
      error: 'Enter a valid Paystack OTP.'
    });
  }

  let txn;

  try {
    // Claim the OTP finalization attempt to prevent two admins
    // from submitting OTPs for the same transfer simultaneously.
    txn = await withTransaction(async client => {
      const result = await client.query(
        `SELECT
          id,
          status,
          payout_reference,
          payout_transfer_code,
          admin_note
         FROM transactions
         WHERE id = $1
         AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!result.rows.length) {
        const error = new Error('Withdrawal not found.');
        error.status = 404;
        throw error;
      }

      const row = result.rows[0];

      if (
        row.status !== 'processing' ||
        !row.payout_reference ||
        !row.payout_transfer_code
      ) {
        const error = new Error(
          'This withdrawal does not have an OTP-required Paystack transfer.'
        );
        error.status = 400;
        throw error;
      }

      if (
        String(row.admin_note || '').includes(
          'OTP finalization is currently being submitted'
        )
      ) {
        const error = new Error(
          'An OTP submission is already being processed. Verify the payout status before trying again.'
        );
        error.status = 409;
        throw error;
      }

      await client.query(
        `UPDATE transactions
         SET admin_note = 'OTP finalization is currently being submitted. Verify the payout before retrying.'
         WHERE id = $1
         AND status = 'processing'`,
        [row.id]
      );

      return row;
    });

  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        success: false,
        error: error.message
      });
    }

    console.error('OTP claim:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Could not prepare OTP finalization.'
    });
  }

  try {
    // Submit the OTP to Paystack.
    // Never store or log the OTP.
    await paystackFinalizeTransfer({
      transferCode: txn.payout_transfer_code,
      otp
    });

    // Verify the reference independently before changing
    // the withdrawal to completed.
    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await query(
        `UPDATE transactions
         SET status = 'completed',
             admin_note = 'Paystack verification confirmed successful payout after OTP finalization.'
         WHERE id = $1
         AND payout_reference = $2
         AND status = 'processing'`,
        [txn.id, txn.payout_reference]
      );

      return res.json({
        success: true,
        message: 'OTP accepted and Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
         AND payout_reference = $3
         AND status = 'processing'`,
        [
          `Paystack verification after OTP finalization returned: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review the payout before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    await query(
      `UPDATE transactions
       SET admin_note = $1
       WHERE id = $2
       AND payout_reference = $3
       AND status = 'processing'`,
      [
        `OTP submitted. Paystack verification status: ${status}. Awaiting final confirmation.`,
        txn.id,
        txn.payout_reference
      ]
    );

    return res.json({
      success: true,
      message: 'OTP submitted. Paystack has not confirmed a final payout result yet. Verify again shortly.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('OTP finalization error:', error.message);

    // Do not mark the transfer failed just because the request
    // timed out. The OTP may have reached Paystack.
    await query(
      `UPDATE transactions
       SET admin_note = 'OTP submission result is uncertain. Verify the Paystack transfer before retrying.'
       WHERE id = $1
       AND payout_reference = $2
       AND status = 'processing'`,
      [txn.id, txn.payout_reference]
    ).catch(updateError => {
      console.error('Could not save OTP note:', updateError.message);
    });

    return res.status(502).json({
      success: false,
      error: 'OTP submission result is uncertain. Verify the existing Paystack payout before trying again.',
      status: 'processing',
      payoutReference: txn.payout_reference
    });
  }
});

// --------------------------------------------------
// VERIFY AN EXISTING PAYSTACK PAYOUT
// Does not initiate another transfer.
// --------------------------------------------------

router.post('/withdraw/:id/verify', async (req, res) => {
  try {
    const result = await query(
      `SELECT id, status, payout_reference
       FROM transactions
       WHERE id = $1
       AND type IN ('withdraw','withdrawal')
       LIMIT 1`,
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        error: 'Withdrawal not found'
      });
    }

    const txn = result.rows[0];

    if (!txn.payout_reference) {
      return res.status(400).json({
        success: false,
        error: 'No Paystack payout reference exists for this withdrawal.'
      });
    }

    if (!['processing', 'payout_failed'].includes(txn.status)) {
      return res.status(400).json({
        success: false,
        error: `Cannot verify a withdrawal with status ${txn.status}`
      });
    }

    const verified = await paystackVerifyTransfer(
      txn.payout_reference
    );

    const status = normalizePaystackStatus(
      verified.transferStatus
    );

    if (status === 'success') {
      await query(
        `UPDATE transactions
         SET status = 'completed',
             admin_note = 'Paystack verification confirmed successful payout.'
         WHERE id = $1
         AND payout_reference = $2
         AND status IN ('processing','payout_failed')`,
        [txn.id, txn.payout_reference]
      );

      return res.json({
        success: true,
        message: 'Paystack confirmed successful payout.',
        status: 'completed',
        payoutReference: txn.payout_reference
      });
    }

    if (isFailedPayout(status)) {
      await query(
        `UPDATE transactions
         SET status = 'payout_failed',
             admin_note = $1
         WHERE id = $2
         AND payout_reference = $3`,
        [
          `Paystack verification result: ${status}. Review before refunding.`,
          txn.id,
          txn.payout_reference
        ]
      );

      return res.json({
        success: true,
        message: `Paystack reports ${status}. Review before refunding.`,
        status: 'payout_failed',
        payoutReference: txn.payout_reference
      });
    }

    return res.json({
      success: true,
      message: 'Paystack has not confirmed a final result yet.',
      status: 'processing',
      paystackStatus: status,
      payoutReference: txn.payout_reference
    });

  } catch (error) {
    console.error('Payout verification:', error.message);

    return res.status(502).json({
      success: false,
      error: 'Could not verify the payout with Paystack. Do not submit another transfer.'
    });
  }
});

// --------------------------------------------------
// REJECT WITHDRAWAL AND REFUND
// Only pending requests can be rejected this way.
// Refund and status change happen in one DB transaction.
// --------------------------------------------------

router.post('/withdraw/:id/reject', async (req, res) => {
  try {
    const result = await withTransaction(async client => {
      const withdrawalResult = await client.query(
        `SELECT *
         FROM transactions
         WHERE id = $1
         AND type IN ('withdraw','withdrawal')
         FOR UPDATE`,
        [req.params.id]
      );

      if (!withdrawalResult.rows.length) {
        const error = new Error('Withdrawal not found');
        error.status = 404;
        throw error;
      }

      const txn = withdrawalResult.rows[0];

      if (txn.status !== 'pending') {
        const error = new Error(
          `Only pending withdrawals can be rejected. Current status: ${txn.status}`
        );
        error.status = 400;
        throw error;
      }

      const refundAmount = Math.abs(Number(txn.amount));

      if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
        throw new Error('Invalid withdrawal refund amount');
      }

      const userResult = await client.query(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + $1
         WHERE id = $2
         RETURNING balance`,
        [refundAmount, txn.user_id]
      );

      if (!userResult.rows.length) {
        throw new Error('Customer wallet not found');
      }

      await client.query(
        `UPDATE transactions
         SET status = 'rejected',
             processed_by = $1,
             processed_at = NOW(),
             admin_note = 'Rejected by admin. Wallet refunded.'
         WHERE id = $2
         AND status = 'pending'`,
        [req.user.id, txn.id]
      );

      return {
        refundAmount,
        balance: Number(userResult.rows[0].balance)
      };
    });

    return res.json({
      success: true,
      message: 'Withdrawal rejected and wallet refunded.',
      refunded: result.refundAmount,
      balance: result.balance
    });

  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        success: false,
        error: error.message
      });
    }

    console.error('Withdrawal rejection:', error.message);

    return res.status(500).json({
      success: false,
      error: 'Withdrawal rejection and refund failed.'
    });
  }
});

// --------------------------------------------------
// BLOCK / UNBLOCK USERS
// --------------------------------------------------

router.post('/users/:id/block', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        error: 'Cannot block yourself'
      });
    }

    await query(
      'UPDATE users SET blocked = true WHERE id = $1',
      [req.params.id]
    );

    return res.json({
      success: true,
      message: 'User suspended'
    });

  } catch (error) {
    console.error(error.message);

    return res.status(500).json({
      error: 'Block failed'
    });
  }
});

router.post('/users/:id/unblock', async (req, res) => {
  try {
    await query(
      'UPDATE users SET blocked = false WHERE id = $1',
      [req.params.id]
    );

    return res.json({
      success: true,
      message: 'User unsuspended'
    });

  } catch (error) {
    console.error(error.message);

    return res.status(500).json({
      error: 'Unblock failed'
    });
  }
});

// --------------------------------------------------
// RESET PASSWORD
// Never return the new password in the API response.
// --------------------------------------------------

router.post('/users/:id/reset-password', async (req, res) => {
  try {
    const { newPassword } = req.body || {};

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({
        error: 'New password must be at least 6 characters'
      });
    }

    const result = await query(
      'SELECT id, email, role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        error: 'User not found'
      });
    }

    if (
      result.rows[0].role === 'admin' &&
      String(result.rows[0].id) !== String(req.user.id)
    ) {
      return res.status(403).json({
        error: 'Cannot reset another admin password'
      });
    }

    const hashed = hashPassword(newPassword);

    await query(
      'UPDATE users SET password = $1 WHERE id = $2',
      [hashed, req.params.id]
    );

    return res.json({
      success: true,
      message: `Password reset for ${result.rows[0].email}.`
    });

  } catch (error) {
    console.error('Password reset:', error.message);

    return res.status(500).json({
      error: 'Reset failed'
    });
  }
});

// --------------------------------------------------
// ADJUST BALANCE
// --------------------------------------------------

router.post('/users/:id/adjust-balance', async (req, res) => {
  try {
    const { amount, type, reason } = req.body || {};
    const amt = Number(amount || 0);

    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({
        error: 'Amount must be greater than zero'
      });
    }

    const delta = type === 'subtract' ? -amt : amt;

    await withTransaction(async client => {
      const updated = await client.query(
        `UPDATE users
         SET balance = balance + $1
         WHERE id = $2
         RETURNING id`,
        [delta, req.params.id]
      );

      if (!updated.rows.length) {
        throw new Error('User not found');
      }

      await client.query(
        `INSERT INTO transactions
         (id, user_id, type, title, amount, status, created_at)
         VALUES ($1,$2,$3,$4,$5,'completed',NOW())`,
        [
          'adj-' + crypto.randomUUID(),
          req.params.id,
          'adjustment',
          reason || 'Admin adjustment',
          delta
        ]
      );
    });

    return res.json({
      success: true,
      message: `Balance ${type === 'subtract' ? 'reduced' : 'added'} by GH₵${amt.toFixed(2)}`
    });

  } catch (error) {
    console.error('Adjust balance:', error.message);

    return res.status(500).json({
      error: 'Adjust failed'
    });
  }
});

// --------------------------------------------------
// PROMOTE AGENT
// --------------------------------------------------

router.post('/users/:id/promote', async (req, res) => {
  try {
    const { tier } = req.body || {};

    if (!['bronze', 'gold', 'diamond'].includes(tier)) {
      return res.status(400).json({
        error: 'Invalid tier'
      });
    }

    await query(
      'UPDATE users SET agent_tier = $1 WHERE id = $2',
      [tier, req.params.id]
    );

    return res.json({
      success: true,
      message: `Promoted to ${tier}`
    });

  } catch (error) {
    console.error(error.message);

    return res.status(500).json({
      error: 'Promote failed'
    });
  }
});

// --------------------------------------------------
// DELETE USER
// --------------------------------------------------

router.delete('/users/:id', async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        error: 'Cannot delete yourself'
      });
    }

    const result = await query(
      'SELECT role FROM users WHERE id = $1',
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        error: 'User not found'
      });
    }

    if (result.rows[0].role === 'admin') {
      return res.status(403).json({
        error: 'Cannot delete admin'
      });
    }

    await withTransaction(async client => {
      await client.query(
        'DELETE FROM transactions WHERE user_id = $1',
        [req.params.id]
      );

      await client.query(
        'DELETE FROM pending_payments WHERE user_id = $1',
        [req.params.id]
      );

      await client.query(
        'DELETE FROM users WHERE id = $1',
        [req.params.id]
      );
    });

    return res.json({
      success: true,
      message: 'User deleted'
    });

  } catch (error) {
    console.error('Delete user:', error.message);

    return res.status(500).json({
      error: 'Delete failed'
    });
  }
});

export default router;
