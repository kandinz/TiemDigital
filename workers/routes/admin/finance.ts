import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { recordAuditLog } from '../../services/audit.ts';
import { creditWalletAtomic, debitWalletAtomic, reconcileWallets } from '../../services/wallet.ts';

export const adminFinanceRoutes = new Hono<AppEnv>();

adminFinanceRoutes.get('/ledger', async (c) => {
  const entryType = c.req.query('type')?.trim();
  const where = entryType ? 'WHERE l.entry_type = ?1' : '';
  const ledgerStmt = c.env.DB.prepare(
    `SELECT l.*, u.username AS user_username
     FROM wallet_ledger l
     JOIN user u ON u.id = l.user_id
     ${where}
     ORDER BY l.created_at DESC, l.rowid DESC
     LIMIT 200`,
  );

  const [rows, walletSum, topupSum, debitSum] = await Promise.all([
    (entryType ? ledgerStmt.bind(entryType) : ledgerStmt).all(),
    c.env.DB.prepare('SELECT COALESCE(SUM(balance_vnd), 0) AS total FROM wallets').first<{ total: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount_vnd), 0) AS total FROM wallet_ledger WHERE entry_type IN ('topup', 'topup_promo')`,
    ).first<{ total: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(ABS(amount_vnd)), 0) AS total FROM wallet_ledger WHERE entry_type = 'order_debit'`,
    ).first<{ total: number }>(),
  ]);

  return c.json({
    entries: rows.results.map((r) => ({
      id: r.id,
      userId: r.user_id,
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
    summary: {
      totalWalletHeldVnd: Number(walletSum?.total ?? 0),
      totalTopupsVnd: Number(topupSum?.total ?? 0),
      totalOrderDebitsVnd: Number(debitSum?.total ?? 0),
    },
  });
});

adminFinanceRoutes.get('/users', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.username, u.role, u.status, COALESCE(w.balance_vnd, 0) AS balance_vnd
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
  const severity = c.req.query('severity')?.trim();
  const action = c.req.query('action')?.trim();
  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (severity === 'info' || severity === 'warn' || severity === 'critical') {
    binds.push(severity);
    clauses.push(`a.severity = ?${binds.length}`);
  }
  if (action) {
    binds.push(`%${action.toLowerCase()}%`);
    clauses.push(`LOWER(a.action) LIKE ?${binds.length}`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await c.env.DB.prepare(
    `SELECT a.*, u.username AS actor_username
     FROM audit_logs a
     LEFT JOIN user u ON u.id = a.actor_id
     ${where}
     ORDER BY a.created_at DESC
     LIMIT 150`,
  )
    .bind(...binds)
    .all();

  return c.json({
    logs: rows.results.map((r) => ({
      ...r,
      actorId: r.actor_id,
      actorRole: r.actor_role,
      actorUsername: r.actor_username ?? null,
      entityType: r.entity_type,
      entityId: r.entity_id,
      metadataJson: r.metadata_json,
      createdAt: r.created_at,
    })),
  });
});
