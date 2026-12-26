import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { recordAuditLog } from '../../services/audit.ts';
import { creditWalletAtomic, debitWalletAtomic, reconcileWallets } from '../../services/wallet.ts';

export const adminFinanceRoutes = new Hono<AppEnv>();

adminFinanceRoutes.get('/ledger', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT l.*, u.email AS user_email, u.username AS user_username
     FROM wallet_ledger l
     JOIN user u ON u.id = l.user_id
     ORDER BY l.created_at DESC, l.rowid DESC
     LIMIT 150`,
  ).all();

  return c.json({
    entries: rows.results.map((r) => ({
      id: r.id,
      userId: r.user_id,
      userEmail: r.user_email,
      userUsername: r.user_username,
      entryType: r.entry_type,
      amountVnd: r.amount_vnd,
      balanceAfterVnd: r.balance_after_vnd,
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      note: r.note,
      createdBy: r.created_by,
      createdAt: r.created_at,
    })),
  });
});

adminFinanceRoutes.get('/users', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.username, u.role, COALESCE(w.balance_vnd, 0) AS balance_vnd
     FROM user u
     LEFT JOIN wallets w ON w.user_id = u.id
     ORDER BY u.createdAt DESC
     LIMIT 100`,
  ).all();
  return c.json({ users: rows.results });
});

const adjustmentSchema = z.object({
  userId: z.string().min(1),
  direction: z.enum(['credit', 'debit']),
  amountVnd: z.number().int().positive().max(100_000_000),
  reason: z.string().min(5).max(500),
  idempotencyKey: z.string().min(8).max(120),
});

adminFinanceRoutes.post('/adjust', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = adjustmentSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid wallet adjustment request', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const nowMs = Date.now();

  if (d.direction === 'credit') {
    const result = await creditWalletAtomic(c.env.DB, {
      userId: d.userId,
      amountVnd: d.amountVnd,
      entryType: 'admin_credit',
      referenceType: 'admin_adjustment',
      referenceId: d.idempotencyKey,
      idempotencyKey: `adj_${d.idempotencyKey}`,
      note: d.reason.trim(),
      createdBy: admin.id,
      nowMs,
    });
    await recordAuditLog(c.env.DB, {
      actorId: admin.id,
      actorRole: 'admin',
      severity: 'warn',
      action: 'admin_wallet_credit',
      entityType: 'wallet',
      entityId: d.userId,
      metadata: { amountVnd: d.amountVnd, reason: d.reason.trim(), replayed: result.replayed },
      nowMs,
    });
    return c.json({ ok: true, balanceAfterVnd: result.balanceAfterVnd, replayed: result.replayed });
  }

  const result = await debitWalletAtomic(c.env.DB, {
    userId: d.userId,
    amountVnd: d.amountVnd,
    entryType: 'admin_debit',
    referenceType: 'admin_adjustment',
    referenceId: d.idempotencyKey,
    idempotencyKey: `adj_${d.idempotencyKey}`,
    note: d.reason.trim(),
    createdBy: admin.id,
    nowMs,
  });
  if (!result.ok) {
    return c.json({ error: 'Insufficient wallet balance for debit' }, 409);
  }
  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    severity: 'warn',
    action: 'admin_wallet_debit',
    entityType: 'wallet',
    entityId: d.userId,
    metadata: { amountVnd: d.amountVnd, reason: d.reason.trim(), replayed: result.replayed },
    nowMs,
  });
  return c.json({ ok: true, balanceAfterVnd: result.balanceAfterVnd, replayed: Boolean(result.replayed) });
});

adminFinanceRoutes.post('/reconcile', async (c) => {
  const report = await reconcileWallets(c.env.DB);
  return c.json({ report });
});

adminFinanceRoutes.get('/audit-logs', async (c) => {
  const rows = await c.env.DB.prepare(
    'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100',
  ).all();
  return c.json({ logs: rows.results });
});
