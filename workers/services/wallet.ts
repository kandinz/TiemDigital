import type { LedgerEntryType } from '../types.ts';
import { createId } from '../lib/ids.ts';
import { recordAuditLog } from './audit.ts';

export interface WalletLedgerRow {
  id: string;
  user_id: string;
  entry_type: LedgerEntryType;
  amount_vnd: number;
  balance_after_vnd: number;
  reference_type: string;
  reference_id: string;
  idempotency_key: string;
  note: string;
  created_by: string | null;
  created_at: number;
}

export interface WalletDebitResult {
  ok: boolean;
  reason?: 'insufficient_balance' | 'invalid_amount';
  ledgerEntry?: WalletLedgerRow;
  balanceAfterVnd: number;
  replayed?: boolean;
}

export interface WalletCreditResult {
  ok: boolean;
  ledgerEntry: WalletLedgerRow;
  balanceAfterVnd: number;
  replayed: boolean;
}

/**
 * Đảm bảo người dùng luôn có bản ghi ví khởi tạo với số dư 0đ.
 */
export async function ensureWallet(
  db: D1Database,
  userId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO wallets (user_id, balance_vnd, created_at, updated_at)
       VALUES (?1, 0, ?2, ?2)`,
    )
    .bind(userId, nowMs)
    .run();
}

/**
 * Đọc số dư ví hiện tại của người dùng (luôn là số nguyên đồng >= 0).
 */
export async function getWalletBalance(db: D1Database, userId: string): Promise<number> {
  await ensureWallet(db, userId);
  const row = await db
    .prepare('SELECT balance_vnd FROM wallets WHERE user_id = ?1')
    .bind(userId)
    .first<{ balance_vnd: number }>();
  return row?.balance_vnd ?? 0;
}

/**
 * Lấy lịch sử sổ cái của người dùng có lọc theo loại giao dịch và phân trang.
 */
export async function listWalletLedger(
  db: D1Database,
  userId: string,
  options: { entryType?: LedgerEntryType; limit?: number; offset?: number } = {},
): Promise<WalletLedgerRow[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);

  if (options.entryType) {
    const res = await db
      .prepare(
        `SELECT * FROM wallet_ledger
         WHERE user_id = ?1 AND entry_type = ?2
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?3 OFFSET ?4`,
      )
      .bind(userId, options.entryType, limit, offset)
      .all<WalletLedgerRow>();
    return res.results;
  }

  const res = await db
    .prepare(
      `SELECT * FROM wallet_ledger
       WHERE user_id = ?1
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?2 OFFSET ?3`,
    )
    .bind(userId, limit, offset)
    .all<WalletLedgerRow>();
  return res.results;
}

/**
 * Chạy các câu lệnh đổi số dư và ghi sổ cái trong một giao dịch rồi trả về dòng sổ cái của `idempotencyKey`.
 * Khóa đã được dùng thì cả giao dịch bị hủy và trả về dòng cũ; không ghi dòng nào (ví thiếu tiền) thì trả về null.
 */
async function postLedgerEntry(
  db: D1Database,
  statements: D1PreparedStatement[],
  idempotencyKey: string,
): Promise<{ entry: WalletLedgerRow; replayed: boolean } | null> {
  let failure: unknown = null;
  try {
    await db.batch(statements);
  } catch (error) {
    failure = error;
  }
  const entry = await db
    .prepare('SELECT * FROM wallet_ledger WHERE idempotency_key = ?1')
    .bind(idempotencyKey)
    .first<WalletLedgerRow>();
  if (entry) {
    return { entry, replayed: failure !== null };
  }
  if (failure !== null) {
    throw failure;
  }
  return null;
}

/**
 * Trừ tiền ví nguyên tử, đảm bảo không âm và chống trừ trùng theo idempotencyKey.
 */
export async function debitWalletAtomic(
  db: D1Database,
  params: {
    userId: string;
    amountVnd: number;
    entryType?: 'order_debit' | 'admin_debit';
    referenceType: string;
    referenceId: string;
    idempotencyKey: string;
    note?: string;
    createdBy?: string | null;
    nowMs?: number;
  },
): Promise<WalletDebitResult> {
  const { userId, amountVnd, idempotencyKey } = params;
  if (!Number.isInteger(amountVnd) || amountVnd <= 0) {
    return { ok: false, reason: 'invalid_amount', balanceAfterVnd: await getWalletBalance(db, userId) };
  }

  const existing = await db
    .prepare('SELECT * FROM wallet_ledger WHERE idempotency_key = ?1')
    .bind(idempotencyKey)
    .first<WalletLedgerRow>();
  if (existing) {
    return {
      ok: true,
      ledgerEntry: existing,
      balanceAfterVnd: existing.balance_after_vnd,
      replayed: true,
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const ledgerId = createId('led');
  const posted = await postLedgerEntry(
    db,
    [
      // Ví thiếu tiền thì không có dòng sổ cái nào được ghi, nên câu trừ tiền bên dưới cũng không chạy.
      db
        .prepare(
          `INSERT INTO wallet_ledger (
            id, user_id, entry_type, amount_vnd, balance_after_vnd,
            reference_type, reference_id, idempotency_key, note, created_by, created_at
          ) SELECT ?1, user_id, ?2, -?3, balance_vnd - ?3, ?4, ?5, ?6, ?7, ?8, ?9
            FROM wallets WHERE user_id = ?10 AND balance_vnd >= ?3`,
        )
        .bind(
          ledgerId,
          params.entryType ?? 'order_debit',
          amountVnd,
          params.referenceType,
          params.referenceId,
          idempotencyKey,
          params.note ?? '',
          params.createdBy ?? null,
          nowMs,
          userId,
        ),
      db
        .prepare(
          `UPDATE wallets SET balance_vnd = balance_vnd - ?1, updated_at = ?2
           WHERE user_id = ?3 AND EXISTS (SELECT 1 FROM wallet_ledger WHERE id = ?4)`,
        )
        .bind(amountVnd, nowMs, userId, ledgerId),
    ],
    idempotencyKey,
  );
  if (!posted) {
    return { ok: false, reason: 'insufficient_balance', balanceAfterVnd: await getWalletBalance(db, userId) };
  }
  return {
    ok: true,
    ledgerEntry: posted.entry,
    balanceAfterVnd: posted.entry.balance_after_vnd,
    replayed: posted.replayed,
  };
}

/** Các câu lệnh cộng tiền ví để chạy chung một batch với việc khác; trùng `idempotencyKey` thì cả batch bị hủy. */
export function walletCreditStatements(
  db: D1Database,
  params: {
    userId: string;
    amountVnd: number;
    entryType: 'topup' | 'topup_promo' | 'admin_credit';
    referenceType: string;
    referenceId: string;
    idempotencyKey: string;
    note: string;
    createdBy?: string | null;
    nowMs: number;
  },
): D1PreparedStatement[] {
  const { userId, amountVnd, nowMs } = params;
  return [
    db
      .prepare('INSERT OR IGNORE INTO wallets (user_id, balance_vnd, created_at, updated_at) VALUES (?1, 0, ?2, ?2)')
      .bind(userId, nowMs),
    db
      .prepare('UPDATE wallets SET balance_vnd = balance_vnd + ?1, updated_at = ?2 WHERE user_id = ?3')
      .bind(amountVnd, nowMs, userId),
    db
      .prepare(
        `INSERT INTO wallet_ledger (
          id, user_id, entry_type, amount_vnd, balance_after_vnd,
          reference_type, reference_id, idempotency_key, note, created_by, created_at
        ) SELECT ?1, user_id, ?2, ?3, balance_vnd, ?4, ?5, ?6, ?7, ?8, ?9 FROM wallets WHERE user_id = ?10`,
      )
      .bind(
        createId('led'),
        params.entryType,
        amountVnd,
        params.referenceType,
        params.referenceId,
        params.idempotencyKey,
        params.note,
        params.createdBy ?? null,
        nowMs,
        userId,
      ),
  ];
}

/**
 * Cộng tiền ví nguyên tử và idempotent (chỉ cộng tối đa 1 lần cho mỗi idempotencyKey).
 * Chỉ sử dụng cho nạp ví hợp lệ hoặc thao tác cộng thủ công của admin có lý do rõ ràng.
 */
export async function creditWalletAtomic(
  db: D1Database,
  params: {
    userId: string;
    amountVnd: number;
    entryType: 'topup' | 'topup_promo' | 'admin_credit';
    referenceType: string;
    referenceId: string;
    idempotencyKey: string;
    note?: string;
    createdBy?: string | null;
    nowMs?: number;
  },
): Promise<WalletCreditResult> {
  if (!Number.isInteger(params.amountVnd) || params.amountVnd <= 0) {
    throw new Error(`Invalid credit amount VND: ${params.amountVnd}`);
  }

  const existing = await db
    .prepare('SELECT * FROM wallet_ledger WHERE idempotency_key = ?1')
    .bind(params.idempotencyKey)
    .first<WalletLedgerRow>();
  if (existing) {
    return { ok: true, ledgerEntry: existing, balanceAfterVnd: existing.balance_after_vnd, replayed: true };
  }

  const posted = await postLedgerEntry(
    db,
    walletCreditStatements(db, {
      ...params,
      note: params.note ?? '',
      nowMs: params.nowMs ?? Date.now(),
    }),
    params.idempotencyKey,
  );
  if (!posted) {
    throw new Error(`Failed to credit wallet for userId=${params.userId} key=${params.idempotencyKey}`);
  }
  return {
    ok: true,
    ledgerEntry: posted.entry,
    balanceAfterVnd: posted.entry.balance_after_vnd,
    replayed: posted.replayed,
  };
}

export interface ReconciliationMismatch {
  userId: string;
  walletBalanceVnd: number;
  ledgerSumVnd: number;
}

export interface ReconciliationReport {
  checkedWallets: number;
  negativeWallets: number;
  mismatches: ReconciliationMismatch[];
  ok: boolean;
  checkedAt: number;
}

/**
 * Đối soát toàn bộ số dư ví với tổng sổ cái hằng ngày và ghi nhận cảnh báo nếu sai lệch.
 */
export async function reconcileWallets(
  db: D1Database,
  nowMs: number = Date.now(),
): Promise<ReconciliationReport> {
  const rows = await db
    .prepare(
      `SELECT w.user_id, w.balance_vnd, COALESCE(SUM(l.amount_vnd), 0) AS ledger_sum
       FROM wallets w
       LEFT JOIN wallet_ledger l ON l.user_id = w.user_id
       GROUP BY w.user_id, w.balance_vnd`,
    )
    .all<{ user_id: string; balance_vnd: number; ledger_sum: number }>();

  const mismatches: ReconciliationMismatch[] = [];
  let negativeWallets = 0;

  for (const row of rows.results) {
    if (row.balance_vnd < 0) {
      negativeWallets += 1;
    }
    if (row.balance_vnd !== row.ledger_sum) {
      mismatches.push({
        userId: row.user_id,
        walletBalanceVnd: row.balance_vnd,
        ledgerSumVnd: row.ledger_sum,
      });
    }
  }

  const ok = negativeWallets === 0 && mismatches.length === 0;
  await recordAuditLog(db, {
    actorId: null,
    actorRole: 'system',
    severity: ok ? 'info' : 'critical',
    action: 'wallet_reconciliation',
    entityType: 'wallet',
    metadata: {
      checkedWallets: rows.results.length,
      negativeWallets,
      mismatchCount: mismatches.length,
      mismatches,
    },
    nowMs,
  });

  return {
    checkedWallets: rows.results.length,
    negativeWallets,
    mismatches,
    ok,
    checkedAt: nowMs,
  };
}
