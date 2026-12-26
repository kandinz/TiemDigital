import type { Env, PaymentIntentKind, PaymentIntentStatus } from '../types.ts';
import type { ParsedBankEmail } from '../payments/provider.ts';
import { createDisplayCode, createId } from '../lib/ids.ts';
import {
  BANK_TIMESTAMP_TOLERANCE_MS,
  PAYMENT_INTENT_TTL_MS,
  PAYMENT_RESERVATION_EXTRA_MS,
  allocateUniquePayableAmount,
  buildNamABankVietQrUrl,
} from '../lib/paymentAmount.ts';
import { getNamABankPublicConfig, getSetting } from '../lib/settings.ts';
import { recordAuditLog } from './audit.ts';
import { sendAdminTelegramAlert } from './notifications.ts';
import { creditWalletAtomic } from './wallet.ts';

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

export interface BankEmailProcessResult {
  status: 'duplicate' | 'spoof_rejected' | 'matched_order' | 'matched_topup' | 'late_ticketed' | 'unmatched_ticketed';
  inboxId?: string;
  intentId?: string;
  ticketId?: string;
}

/**
 * Tạo phiếu thanh toán QR Nam A Bank với số tiền lẻ duy nhất dùng chung cho cả đơn hàng và nạp ví.
 */
export async function createPaymentIntent(
  db: D1Database,
  params: {
    kind: PaymentIntentKind;
    userId: string;
    orderId?: string | null;
    originalVnd: number;
    addInfo?: string;
    nowMs?: number;
  },
): Promise<PaymentIntentRow> {
  const nowMs = params.nowMs ?? Date.now();
  if (params.kind === 'wallet_topup') {
    const minTopup = await getSetting<number>(db, 'wallet.min_topup_vnd', 10_000);
    const maxTopup = await getSetting<number>(db, 'wallet.max_topup_vnd', 5_000_000);
    if (!Number.isInteger(params.originalVnd) || params.originalVnd < minTopup || params.originalVnd > maxTopup) {
      throw new Error(`Wallet topup amount must be between ${minTopup} and ${maxTopup} VND`);
    }
  }

  const bankConfig = await getNamABankPublicConfig(db);
  const allocation = await allocateUniquePayableAmount(db, params.originalVnd, nowMs);
  const id = createId('pay');
  const expiresAt = nowMs + PAYMENT_INTENT_TTL_MS;
  const reservationUntil = expiresAt + PAYMENT_RESERVATION_EXTRA_MS;
  const addInfo = params.addInfo ?? `TD ${id.slice(-8).toUpperCase()}`;
  const qrUrl = buildNamABankVietQrUrl({
    bankCode: bankConfig.bankCode,
    accountNumber: bankConfig.accountNumber,
    accountName: bankConfig.accountName,
    amountVnd: allocation.payableVnd,
    addInfo,
  });

  await db
    .prepare(
      `INSERT INTO payment_intents (
        id, kind, user_id, order_id, original_vnd, discount_vnd, payable_vnd,
        status, bank_code, account_number, account_name, qr_url,
        expires_at, reservation_until, created_at, updated_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`,
    )
    .bind(
      id,
      params.kind,
      params.userId,
      params.orderId ?? null,
      allocation.originalVnd,
      allocation.discountVnd,
      allocation.payableVnd,
      bankConfig.bankCode,
      bankConfig.accountNumber,
      bankConfig.accountName,
      qrUrl,
      expiresAt,
      reservationUntil,
      nowMs,
    )
    .run();

  const row = await db
    .prepare('SELECT * FROM payment_intents WHERE id = ?1')
    .bind(id)
    .first<PaymentIntentRow>();
  return row!;
}

/**
 * Chuyển trạng thái các phiếu chờ thanh toán quá 15 phút sang expired (vẫn giữ chỗ số tiền thêm 60 phút).
 */
export async function expireOverduePaymentIntents(
  db: D1Database,
  nowMs: number = Date.now(),
): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE payment_intents
       SET status = 'expired', updated_at = ?1
       WHERE status = 'pending' AND expires_at < ?1`,
    )
    .bind(nowMs)
    .run();
  return result.meta?.changes ?? 0;
}

function isTrustedSender(senderAddress: string, expectedDomains: string[]): boolean {
  const normalized = senderAddress.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex === -1) {
    return false;
  }
  const domain = normalized.slice(atIndex + 1);
  return expectedDomains.some((expected) => {
    const clean = expected.trim().toLowerCase();
    return domain === clean || domain.endsWith(`.${clean}`);
  });
}

function matchesAccountIdentity(
  email: ParsedBankEmail,
  lastFourDigits: string,
  expectedAccountName: string,
): boolean {
  if (lastFourDigits && lastFourDigits !== '0000') {
    const cleanMask = email.accountNumberMasked.replace(/\D/g, '');
    if (!cleanMask.endsWith(lastFourDigits)) {
      return false;
    }
  }
  if (expectedAccountName && expectedAccountName !== 'CHU TAI KHOAN SHOP' && email.accountName) {
    return email.accountName.trim().toUpperCase().includes(expectedAccountName.trim().toUpperCase());
  }
  return true;
}

async function createPaymentIssueTicket(
  db: D1Database,
  params: {
    userId: string | null;
    orderId: string | null;
    bankInboxId: string;
    subject: string;
    description: string;
    priority: 'high' | 'urgent';
    nowMs: number;
  },
): Promise<string> {
  const ticketId = createId('tkt');
  const ticketCode = createDisplayCode('TKT');
  await db
    .prepare(
      `INSERT INTO tickets (
        id, ticket_code, user_id, category, status, priority, subject, description,
        order_id, bank_inbox_id, created_at, updated_at
      ) VALUES (?1, ?2, ?3, 'payment_issue', 'open', ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
    )
    .bind(
      ticketId,
      ticketCode,
      params.userId,
      params.priority,
      params.subject,
      params.description,
      params.orderId,
      params.bankInboxId,
      params.nowMs,
    )
    .run();

  await db
    .prepare(
      `INSERT INTO ticket_messages (id, ticket_id, author_id, author_role, body, created_at)
       VALUES (?1, ?2, NULL, 'system', ?3, ?4)`,
    )
    .bind(createId('msg'), ticketId, params.description, params.nowMs)
    .run();

  return ticketId;
}

/**
 * Xử lý email báo biến động số dư Nam A Bank hoặc webhook dự phòng SePay.
 * Quy tắc:
 * - Chống trùng theo external_message_id.
 * - Kiểm tra nguồn gửi và xác thực DKIM/SPF; email giả mạo bị từ chối và cảnh báo ngay.
 * - Đúng hạn (nới 2 phút): tự động cộng ví (kèm topup_promo để đủ số tiền gốc) hoặc kích hoạt giao đơn.
 * - Chuyển trễ (trong 60 phút giữ chỗ) hoặc không khớp: KHÔNG tự cộng tiền, KHÔNG tự giao hàng; tạo payment_issue ticket cho admin.
 */
export async function processIncomingBankEmail(
  env: Env,
  email: ParsedBankEmail,
  options: {
    nowMs?: number;
    onOrderPaid?: (orderId: string) => Promise<void>;
  } = {},
): Promise<BankEmailProcessResult> {
  const db = env.DB;
  const nowMs = options.nowMs ?? Date.now();

  // Bước 1: Kiểm tra chống đọc trùng cùng một email ngân hàng.
  const duplicate = await db
    .prepare('SELECT id FROM bank_inbox WHERE external_message_id = ?1')
    .bind(email.externalMessageId)
    .first<{ id: string }>();
  if (duplicate) {
    return { status: 'duplicate', inboxId: duplicate.id };
  }

  const bankConfig = await getNamABankPublicConfig(db);
  const inboxId = createId('ibx');

  // Bước 2: Kiểm tra chống giả mạo cho nguồn Gmail Nam A Bank.
  const isGmailSource = email.source === 'gmail_namabank';
  const senderOk = !isGmailSource || isTrustedSender(email.senderAddress, bankConfig.expectedSenderDomains);
  const authOk = !isGmailSource || email.authHeaderVerified;
  const identityOk = !isGmailSource || matchesAccountIdentity(email, bankConfig.lastFourDigits, bankConfig.accountName);

  if (!senderOk || !authOk || !identityOk) {
    await db
      .prepare(
        `INSERT INTO bank_inbox (
          id, source, external_message_id, sender_address, auth_header_verified,
          account_number_masked, account_name, amount_vnd, bank_timestamp_ms,
          subject, raw_excerpt, match_status, received_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'spoof_rejected', ?12)`,
      )
      .bind(
        inboxId,
        email.source,
        email.externalMessageId,
        email.senderAddress,
        email.authHeaderVerified ? 1 : 0,
        email.accountNumberMasked,
        email.accountName,
        email.amountVnd,
        email.bankTimestampMs,
        email.subject,
        email.rawExcerpt.slice(0, 500),
        nowMs,
      )
      .run();

    await recordAuditLog(db, {
      actorId: null,
      actorRole: 'system',
      severity: 'critical',
      action: 'bank_email_spoof_rejected',
      entityType: 'bank_inbox',
      entityId: inboxId,
      metadata: {
        source: email.source,
        senderAddress: email.senderAddress,
        authHeaderVerified: email.authHeaderVerified,
        amountVnd: email.amountVnd,
        senderOk,
        authOk,
        identityOk,
      },
      nowMs,
    });

    await sendAdminTelegramAlert(
      env,
      `[SECURITY] Spoofed bank email rejected (inbox ${inboxId}): from=${email.senderAddress}, amount=${email.amountVnd} VND`,
      { inboxId },
    );

    return { status: 'spoof_rejected', inboxId };
  }

  // Bước 3: Tìm payment_intent khớp chính xác số tiền lẻ còn trong thời gian giữ chỗ.
  const intent = await db
    .prepare(
      `SELECT * FROM payment_intents
       WHERE payable_vnd = ?1
         AND status IN ('pending', 'expired')
         AND reservation_until >= ?2
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(email.amountVnd, email.bankTimestampMs)
    .first<PaymentIntentRow>();

  // Bước 4: Không tìm thấy phiếu khớp -> ghi nhận unmatched và mở payment_issue ticket.
  if (!intent) {
    await db
      .prepare(
        `INSERT INTO bank_inbox (
          id, source, external_message_id, sender_address, auth_header_verified,
          account_number_masked, account_name, amount_vnd, bank_timestamp_ms,
          subject, raw_excerpt, match_status, received_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'unmatched', ?12)`,
      )
      .bind(
        inboxId,
        email.source,
        email.externalMessageId,
        email.senderAddress,
        email.authHeaderVerified ? 1 : 0,
        email.accountNumberMasked,
        email.accountName,
        email.amountVnd,
        email.bankTimestampMs,
        email.subject,
        email.rawExcerpt.slice(0, 500),
        nowMs,
      )
      .run();

    const ticketId = await createPaymentIssueTicket(db, {
      userId: null,
      orderId: null,
      bankInboxId: inboxId,
      priority: 'high',
      subject: `Khoản chuyển ${email.amountVnd.toLocaleString('vi-VN')}đ chưa khớp`,
      description: `Hệ thống nhận được ${email.amountVnd.toLocaleString('vi-VN')}đ qua ${email.source} nhưng không khớp phiếu thanh toán đang chờ. Admin vui lòng đối soát và gán cho đơn hàng hoặc ví khách.`,
      nowMs,
    });

    await sendAdminTelegramAlert(
      env,
      `[PAYMENT] Unmatched bank transfer ${email.amountVnd} VND (inbox ${inboxId}, ticket ${ticketId})`,
      { inboxId, ticketId },
    );

    return { status: 'unmatched_ticketed', inboxId, ticketId };
  }

  const lowerBound = intent.created_at - BANK_TIMESTAMP_TOLERANCE_MS;
  const upperBound = intent.expires_at + BANK_TIMESTAMP_TOLERANCE_MS;
  const isOnTime =
    email.bankTimestampMs >= lowerBound && email.bankTimestampMs <= upperBound && intent.status === 'pending';

  // Bước 5: Chuyển trễ sau khi hết hạn 15 phút (nhưng còn trong 60 phút giữ chỗ) -> tạo ticket, KHÔNG tự giao/tự cộng.
  if (!isOnTime) {
    await db
      .prepare(
        `INSERT INTO bank_inbox (
          id, source, external_message_id, sender_address, auth_header_verified,
          account_number_masked, account_name, amount_vnd, bank_timestamp_ms,
          subject, raw_excerpt, match_status, matched_intent_id, received_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'late_matched_ticket', ?12, ?13)`,
      )
      .bind(
        inboxId,
        email.source,
        email.externalMessageId,
        email.senderAddress,
        email.authHeaderVerified ? 1 : 0,
        email.accountNumberMasked,
        email.accountName,
        email.amountVnd,
        email.bankTimestampMs,
        email.subject,
        email.rawExcerpt.slice(0, 500),
        intent.id,
        nowMs,
      )
      .run();

    await db
      .prepare(
        `UPDATE payment_intents
         SET status = 'late_ticketed', matched_inbox_id = ?1, updated_at = ?2
         WHERE id = ?3 AND status IN ('pending', 'expired')`,
      )
      .bind(inboxId, nowMs, intent.id)
      .run();

    const ticketId = await createPaymentIssueTicket(db, {
      userId: intent.user_id,
      orderId: intent.order_id,
      bankInboxId: inboxId,
      priority: 'high',
      subject: `Chuyển khoản trễ ${email.amountVnd.toLocaleString('vi-VN')}đ (phiếu ${intent.id})`,
      description: `Khách đã chuyển ${email.amountVnd.toLocaleString('vi-VN')}đ sau thời hạn 15 phút của phiếu ${intent.id} (${intent.kind}). Theo chính sách, hệ thống không tự giao hàng và không tự cộng ví. Admin vui lòng kiểm tra và xử lý thủ công.`,
      nowMs,
    });

    await sendAdminTelegramAlert(
      env,
      `[PAYMENT] Late transfer received for intent ${intent.id} (${email.amountVnd} VND) -> ticket ${ticketId}`,
      { inboxId, intentId: intent.id, ticketId },
    );

    return { status: 'late_ticketed', inboxId, intentId: intent.id, ticketId };
  }

  // Bước 6: Khớp đúng hạn -> chuyển nguyên tử trạng thái phiếu sang matched rồi cộng ví hoặc kích hoạt giao đơn.
  const locked = await db
    .prepare(
      `UPDATE payment_intents
       SET status = 'matched', matched_inbox_id = ?1, updated_at = ?2
       WHERE id = ?3 AND status = 'pending'
       RETURNING id`,
    )
    .bind(inboxId, nowMs, intent.id)
    .first<{ id: string }>();

  if (!locked) {
    return { status: 'duplicate', intentId: intent.id };
  }

  await db
    .prepare(
      `INSERT INTO bank_inbox (
        id, source, external_message_id, sender_address, auth_header_verified,
        account_number_masked, account_name, amount_vnd, bank_timestamp_ms,
        subject, raw_excerpt, match_status, matched_intent_id, received_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'matched', ?12, ?13)`,
    )
    .bind(
      inboxId,
      email.source,
      email.externalMessageId,
      email.senderAddress,
      email.authHeaderVerified ? 1 : 0,
      email.accountNumberMasked,
      email.accountName,
      email.amountVnd,
      email.bankTimestampMs,
      email.subject,
      email.rawExcerpt.slice(0, 500),
      intent.id,
      nowMs,
    )
    .run();

  if (intent.kind === 'wallet_topup') {
    await creditWalletAtomic(db, {
      userId: intent.user_id,
      amountVnd: intent.payable_vnd,
      entryType: 'topup',
      referenceType: 'payment_intent',
      referenceId: intent.id,
      idempotencyKey: `topup_main_${intent.id}`,
      note: `Bank transfer topup via ${email.source}`,
      nowMs,
    });
    if (intent.discount_vnd > 0) {
      await creditWalletAtomic(db, {
        userId: intent.user_id,
        amountVnd: intent.discount_vnd,
        entryType: 'topup_promo',
        referenceType: 'payment_intent',
        referenceId: intent.id,
        idempotencyKey: `topup_promo_${intent.id}`,
        note: `Unique amount discount offset for intent ${intent.id}`,
        nowMs,
      });
    }
    return { status: 'matched_topup', inboxId, intentId: intent.id };
  }

  if (intent.order_id) {
    await db
      .prepare(
        `UPDATE orders
         SET payment_status = 'paid',
             status = CASE WHEN status = 'pending_payment' THEN 'preparing' ELSE status END,
             paid_at = COALESCE(paid_at, ?1),
             updated_at = ?1
         WHERE id = ?2`,
      )
      .bind(nowMs, intent.order_id)
      .run();

    if (options.onOrderPaid) {
      await options.onOrderPaid(intent.order_id);
    }
  }

  return { status: 'matched_order', inboxId, intentId: intent.id };
}
