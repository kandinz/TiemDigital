import type { Env, PaymentIntentKind, PaymentIntentStatus } from '../types.ts';
import type { PaymentEvent } from '../routes/hub.ts';
import { cancelHubPayment, HubRequestError, reserveHubPayment } from '../lib/hub.ts';
import { createDisplayCode, createId } from '../lib/ids.ts';
import { getSetting } from '../lib/settings.ts';
import { walletCreditStatements } from './wallet.ts';

const NAM_A_BANK_BIN = '970428';

export interface PaymentIntentRow {
  id: string;
  kind: PaymentIntentKind;
  user_id: string;
  order_id: string | null;
  original_vnd: number;
  discount_vnd: number;
  payable_vnd: number;
  status: PaymentIntentStatus;
  bank_code: string;
  account_number: string;
  account_name: string;
  qr_url: string;
  expires_at: number;
  reservation_until: number;
  matched_inbox_id: string | null;
  created_at: number;
  updated_at: number;
}

/** Số tiền trung tâm đã giữ riêng cho một phiếu chưa lưu. */
export interface ReservedPayment {
  /** Mã phiếu ở cả hai nơi; admin đọc nó ở trang giao dịch của trung tâm, nên phiếu của đơn dùng luôn mã đơn. */
  id: string;
  userId: string;
  originalVnd: number;
  payableVnd: number;
  expiresAt: number;
  accountNumber: string;
  accountName: string;
}

/** Chưa nhận chuyển khoản được; `message` hiện thẳng cho người mua. */
export class PaymentRefusedError extends Error {
  readonly statusCode: 400 | 403 | 409 | 503;

  constructor(statusCode: 400 | 403 | 409 | 503, message: string) {
    super(message);
    this.name = 'PaymentRefusedError';
    this.statusCode = statusCode;
  }
}

/** Đổi lỗi của trung tâm thành câu người mua hiểu được. */
function toRefusal(error: unknown): PaymentRefusedError {
  const code = error instanceof HubRequestError ? error.code : '';
  if (code === 'too_many_waiting') {
    return new PaymentRefusedError(409, 'Bạn đang có quá nhiều phiếu chờ chuyển khoản. Hãy trả hoặc đợi phiếu cũ hết hạn rồi thử lại.');
  }
  if (code === 'invalid_request') {
    return new PaymentRefusedError(400, 'Số tiền chuyển khoản phải từ 2.000đ đến 100.000.000đ.');
  }
  if (code === 'user_banned') {
    return new PaymentRefusedError(403, 'Tài khoản của bạn đã bị khóa.');
  }
  console.error('Cannot reserve a bank transfer', { error: error instanceof Error ? error.message : String(error) });
  return new PaymentRefusedError(503, 'Chưa nhận chuyển khoản được. Hãy thử lại sau ít phút hoặc trả bằng ví.');
}

/** Giữ một số tiền lẻ riêng ở trung tâm cho một phiếu sắp tạo; không giữ được thì ném `PaymentRefusedError`. */
export async function reservePayment(
  env: Env,
  params: { id: string; userId: string; originalVnd: number },
): Promise<ReservedPayment> {
  const { id, userId, originalVnd } = params;
  try {
    const { amount, expiresAt, bank } = await reserveHubPayment(env, { ref: id, userId, price: originalVnd });
    if (!bank) {
      throw new HubRequestError(503, 'bank_not_ready');
    }
    return { id, userId, originalVnd, payableVnd: amount, expiresAt, ...bank };
  } catch (error) {
    throw toRefusal(error);
  }
}

/** Trả lại số tiền đã giữ khi phiếu không tạo được; không trả được thì nó tự hết hạn. */
export async function releasePayment(env: Env, reserved: ReservedPayment): Promise<void> {
  await cancelHubPayment(env, reserved.id).catch(() => undefined);
}

/** Ảnh VietQR chỉ hiện mã QR và điền sẵn số tiền, giữ nguyên nội dung mặc định của app ngân hàng. */
export function buildVietQrUrl(params: {
  bankCode?: string;
  accountNumber: string;
  payableVnd: number;
}): string {
  const bankCode = params.bankCode || NAM_A_BANK_BIN;
  const query = new URLSearchParams({
    amount: String(params.payableVnd),
  });
  return `https://img.vietqr.io/image/${encodeURIComponent(bankCode)}-${encodeURIComponent(params.accountNumber)}-qr_only.svg?${query}`;
}

/** Ảnh VietQR định dạng PNG dành cho Telegram sendPhoto (không hỗ trợ SVG). */
export function buildVietQrPngUrl(params: {
  bankCode?: string;
  accountNumber: string;
  payableVnd: number;
}): string {
  const bankCode = params.bankCode || NAM_A_BANK_BIN;
  const query = new URLSearchParams({
    amount: String(params.payableVnd),
  });
  return `https://img.vietqr.io/image/${encodeURIComponent(bankCode)}-${encodeURIComponent(params.accountNumber)}-qr_only.png?${query}`;
}

/** Lưu phiếu thanh toán cho số tiền đã giữ. */
export async function savePaymentIntent(
  db: D1Database,
  reserved: ReservedPayment,
  params: { kind: PaymentIntentKind; orderId?: string; nowMs?: number },
): Promise<PaymentIntentRow> {
  const nowMs = params.nowMs ?? Date.now();
  const row = await db
    .prepare(
      `INSERT INTO payment_intents (
        id, kind, user_id, order_id, original_vnd, discount_vnd, payable_vnd,
        status, bank_code, account_number, account_name, qr_url,
        expires_at, reservation_until, created_at, updated_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8, ?9, ?10, ?11, ?12, ?12, ?13, ?13)
      RETURNING *`,
    )
    .bind(
      reserved.id,
      params.kind,
      reserved.userId,
      params.orderId ?? null,
      reserved.originalVnd,
      // Giá sát mức tối thiểu thì trung tâm cộng thêm vài đồng thay vì bớt.
      Math.max(0, reserved.originalVnd - reserved.payableVnd),
      reserved.payableVnd,
      NAM_A_BANK_BIN,
      reserved.accountNumber,
      reserved.accountName,
      buildVietQrUrl({ accountNumber: reserved.accountNumber, payableVnd: reserved.payableVnd }),
      reserved.expiresAt,
      nowMs,
    )
    .first<PaymentIntentRow>();
  return row!;
}

/** Tạo phiếu nạp ví. */
export async function createTopupIntent(
  env: Env,
  params: { userId: string; amountVnd: number },
): Promise<PaymentIntentRow> {
  const [minTopup, maxTopup] = await Promise.all([
    getSetting<number>(env.DB, 'wallet.min_topup_vnd', 10_000),
    getSetting<number>(env.DB, 'wallet.max_topup_vnd', 5_000_000),
  ]);
  if (params.amountVnd < minTopup || params.amountVnd > maxTopup) {
    throw new PaymentRefusedError(
      400,
      `Số tiền nạp phải từ ${minTopup.toLocaleString('vi-VN')}đ đến ${maxTopup.toLocaleString('vi-VN')}đ.`,
    );
  }
  const reserved = await reservePayment(env, {
    id: createDisplayCode('NAP'),
    userId: params.userId,
    originalVnd: params.amountVnd,
  });
  try {
    return await savePaymentIntent(env.DB, reserved, { kind: 'wallet_topup' });
  } catch (error) {
    await releasePayment(env, reserved);
    throw error;
  }
}

/**
 * Chuyển các phiếu chờ quá hạn sang expired và tự động hủy các đơn hàng chưa thanh toán tương ứng
 * (bao gồm cả đơn cũ có phiếu đã expired từ trước).
 */
export async function expireOverduePaymentIntents(
  db: D1Database,
  nowMs: number = Date.now(),
): Promise<{ expiredIntents: number; cancelledOrders: number }> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE payment_intents
         SET status = 'expired', updated_at = ?1
         WHERE status = 'pending' AND expires_at <= ?1`,
      )
      .bind(nowMs),
    db
      .prepare(
        `UPDATE orders
         SET status = 'cancelled', updated_at = ?1
         WHERE status = 'pending_payment'
           AND payment_status = 'unpaid'
           AND EXISTS (
             SELECT 1 FROM payment_intents p
             WHERE p.order_id = orders.id
               AND p.kind = 'order'
               AND p.status = 'expired'
           )
           AND NOT EXISTS (
             SELECT 1 FROM payment_intents p2
             WHERE p2.order_id = orders.id
               AND (p2.status = 'matched' OR (p2.status = 'pending' AND p2.expires_at > ?1))
           )`,
      )
      .bind(nowMs),
  ]);
  return {
    expiredIntents: results[0]?.meta?.changes ?? 0,
    cancelledOrders: results[1]?.meta?.changes ?? 0,
  };
}

/**
 * Chuyển các phiếu quá hạn và tự động hủy đơn hàng chưa thanh toán quá hạn của một người dùng.
 */
export async function expireOverdueOrdersForUser(
  db: D1Database,
  userId: string,
  nowMs: number = Date.now(),
): Promise<number> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE payment_intents
         SET status = 'expired', updated_at = ?1
         WHERE user_id = ?2 AND status = 'pending' AND expires_at <= ?1`,
      )
      .bind(nowMs, userId),
    db
      .prepare(
        `UPDATE orders
         SET status = 'cancelled', updated_at = ?1
         WHERE user_id = ?2
           AND status = 'pending_payment'
           AND payment_status = 'unpaid'
           AND EXISTS (
             SELECT 1 FROM payment_intents p
             WHERE p.order_id = orders.id
               AND p.kind = 'order'
               AND p.status = 'expired'
           )
           AND NOT EXISTS (
             SELECT 1 FROM payment_intents p2
             WHERE p2.order_id = orders.id
               AND (p2.status = 'matched' OR (p2.status = 'pending' AND p2.expires_at > ?1))
           )`,
      )
      .bind(nowMs, userId),
  ]);
  return results[1]?.meta?.changes ?? 0;
}

/**
 * Chuyển các phiếu quá hạn của một đơn hàng và hủy đơn nếu không còn phiếu hợp lệ hoặc đã khớp.
 */
export async function expireOverdueOrderById(
  db: D1Database,
  orderId: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE payment_intents
         SET status = 'expired', updated_at = ?1
         WHERE order_id = ?2 AND kind = 'order' AND status = 'pending' AND expires_at <= ?1`,
      )
      .bind(nowMs, orderId),
    db
      .prepare(
        `UPDATE orders
         SET status = 'cancelled', updated_at = ?1
         WHERE id = ?2
           AND status = 'pending_payment'
           AND payment_status = 'unpaid'
           AND EXISTS (
             SELECT 1 FROM payment_intents p
             WHERE p.order_id = orders.id
               AND p.kind = 'order'
               AND p.status = 'expired'
           )
           AND NOT EXISTS (
             SELECT 1 FROM payment_intents p2
             WHERE p2.order_id = orders.id
               AND (p2.status = 'matched' OR (p2.status = 'pending' AND p2.expires_at > ?1))
           )`,
      )
      .bind(nowMs, orderId),
  ]);
  return (results[1]?.meta?.changes ?? 0) > 0;
}

/**
 * Đồng bộ trạng thái quá hạn cho một phiếu thanh toán khi đọc và hủy đơn liên quan nếu là phiếu đơn hàng.
 */
export async function expireOverduePaymentIntentById(
  db: D1Database,
  intent: Pick<PaymentIntentRow, 'id' | 'kind' | 'order_id' | 'status' | 'expires_at'>,
  nowMs: number = Date.now(),
): Promise<PaymentIntentStatus> {
  if (
    intent.kind === 'order' &&
    intent.order_id &&
    (intent.status === 'expired' || (intent.status === 'pending' && intent.expires_at <= nowMs))
  ) {
    await expireOverdueOrderById(db, intent.order_id, nowMs);
    return 'expired';
  }
  if (intent.status === 'pending' && intent.expires_at <= nowMs) {
    await db
      .prepare(
        `UPDATE payment_intents
         SET status = 'expired', updated_at = ?1
         WHERE id = ?2 AND status = 'pending' AND expires_at <= ?1`,
      )
      .bind(nowMs, intent.id)
      .run();
    return 'expired';
  }
  return intent.status;
}

/** Kiểm tra khoản tiền đã được ghi nhận hay chưa. */
async function isSettled(db: D1Database, transactionId: string): Promise<boolean> {
  return (
    (await db.prepare('SELECT 1 FROM bank_inbox WHERE external_message_id = ?1').bind(transactionId).first()) !== null
  );
}

export interface SettlePaymentResult {
  paidOrderId: string | null;
  creditedWalletVnd: number;
  creditedNote: string | null;
  topupIntentId: string | null;
}

/**
 * Ghi một khoản tiền và áp dụng nó trong cùng một batch. Tiền trả đủ một phiếu còn mở thì trả đơn hoặc nạp ví của phiếu đó.
 * Mọi khoản khác, kể cả tiền của đơn đã trả hoặc đã hủy và phần chuyển dư, đều vào ví của khách.
 */
async function trySettle(db: D1Database, event: PaymentEvent, nowMs: number): Promise<SettlePaymentResult> {
  const { transactionId, userId, amount } = event;
  const intent =
    event.ref === null
      ? null
      : await db
          .prepare(
            `SELECT p.*, o.status AS order_status
             FROM payment_intents p
             LEFT JOIN orders o ON o.id = p.order_id
             WHERE p.id = ?1 AND p.user_id = ?2`,
          )
          .bind(event.ref, userId)
          .first<PaymentIntentRow & { order_status: string | null }>();

  const paysIntent =
    intent !== null &&
    intent.status !== 'matched' &&
    amount >= intent.payable_vnd &&
    (intent.kind === 'wallet_topup' || intent.order_status === 'pending_payment');
  const paysOrder = paysIntent && intent.kind === 'order';
  const inboxId = createId('ibx');

  const statements = [
    db
      .prepare(
        `INSERT INTO bank_inbox (
          id, source, external_message_id, auth_header_verified, amount_vnd, bank_timestamp_ms,
          match_status, matched_intent_id, received_at
        ) VALUES (?1, 'gmail_namabank', ?2, 1, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        inboxId,
        transactionId,
        amount,
        event.paidAt,
        event.type === 'paid' ? 'matched' : 'manually_assigned',
        paysIntent ? intent.id : null,
        nowMs,
      ),
  ];
  if (paysIntent) {
    statements.push(
      db
        .prepare(`UPDATE payment_intents SET status = 'matched', matched_inbox_id = ?1, updated_at = ?2 WHERE id = ?3`)
        .bind(inboxId, nowMs, intent.id),
    );
  }
  if (paysOrder) {
    statements.push(
      db
        .prepare(
          `UPDATE orders
           SET payment_status = 'paid', status = 'preparing', paid_at = ?1, fulfillment_due = 1, updated_at = ?1
           WHERE id = ?2`,
        )
        .bind(nowMs, intent.order_id),
    );
  }

  const reference = { userId, referenceType: 'bank_inbox', referenceId: inboxId, nowMs };
  const toWallet = paysOrder ? amount - intent.payable_vnd : amount;
  const walletNote = paysOrder ? 'Phần chuyển khoản dư của đơn hàng' : 'Chuyển khoản ngân hàng';
  if (toWallet > 0) {
    statements.push(
      ...walletCreditStatements(db, {
        ...reference,
        amountVnd: toWallet,
        entryType: 'topup',
        idempotencyKey: `bank_${transactionId}`,
        note: walletNote,
      }),
    );
  }
  const promoVnd = paysIntent && !paysOrder && intent.discount_vnd > 0 ? intent.discount_vnd : 0;
  if (promoVnd > 0) {
    statements.push(
      ...walletCreditStatements(db, {
        ...reference,
        amountVnd: promoVnd,
        entryType: 'topup_promo',
        idempotencyKey: `topup_promo_${intent!.id}`,
        note: 'Bù phần tiền lẻ đã bớt để nhận ra phiếu',
      }),
    );
  }
  await db.batch(statements);
  return {
    paidOrderId: paysOrder && intent.order_id ? intent.order_id : null,
    creditedWalletVnd: toWallet + promoVnd,
    creditedNote: toWallet + promoVnd > 0 ? walletNote : null,
    topupIntentId: paysIntent && !paysOrder ? intent.id : null,
  };
}

/** Xử lý một tin báo tiền của trung tâm; nhận lại cùng một giao dịch thì không tính thêm. */
export async function settlePayment(
  db: D1Database,
  event: PaymentEvent,
  nowMs: number,
): Promise<SettlePaymentResult> {
  if (await isSettled(db, event.transactionId)) {
    return { paidOrderId: null, creditedWalletVnd: 0, creditedNote: null, topupIntentId: null };
  }
  try {
    return await trySettle(db, event, nowMs);
  } catch (error) {
    // Tin gửi lặp cùng lúc đã ghi xong, hoặc một khoản khác vừa trả phiếu này: khi đó tính lại theo trạng thái mới.
    if (await isSettled(db, event.transactionId)) {
      return { paidOrderId: null, creditedWalletVnd: 0, creditedNote: null, topupIntentId: null };
    }
    console.warn('Retrying payment', {
      transactionId: event.transactionId,
      error: error instanceof Error ? error.message : String(error),
    });
    return await trySettle(db, event, nowMs);
  }
}
