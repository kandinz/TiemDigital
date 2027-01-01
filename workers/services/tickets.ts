import type {
  Env,
  SupplierClaimStatus,
  TicketCategory,
  TicketPriority,
  TicketResolutionAction,
  TicketStatus,
  UserRole,
} from '../types.ts';
import { createDisplayCode, createId } from '../lib/ids.ts';
import { encryptSecret } from '../lib/crypto.ts';
import { isWarrantyEligible } from '../lib/warranty.ts';
import { recordAuditLog } from './audit.ts';
import {
  sendStructuredAdminAlert,
  sendStructuredAdminPhotoAlert,
  type TelegramAlertField,
} from './notifications.ts';
import type { DeliveredItemRow, OrderItemRow } from './orders.ts';
import { notifyCustomerOrderUpdate, notifyCustomerWalletCredit } from './telegramBroadcast.ts';
import { creditWalletAtomic, getWalletBalance } from './wallet.ts';

const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const TICKET_REASON_LABELS: Record<string, string> = {
  login_failed: 'Không đăng nhập được / sai mật khẩu',
  subscription_lost: 'Mất gói bản quyền giữa chừng',
  key_invalid: 'Key báo lỗi khi kích hoạt',
  other: 'Lý do khác',
};

/**
 * Chuyển mã lý do yêu cầu bảo hành sang nhãn tiếng Việt dễ đọc; giữ nguyên nếu là mã tùy chỉnh.
 */
export function formatTicketReason(reasonCode?: string | null): string | null {
  const normalized = reasonCode?.trim();
  if (!normalized) {
    return null;
  }
  return TICKET_REASON_LABELS[normalized] ?? normalized;
}

function formatCustomerLabel(
  user: { username?: string | null; displayUsername?: string | null; name?: string | null } | null,
  fallbackUserId: string,
): string {
  const username = (user?.displayUsername || user?.username || '').trim();
  const name = (user?.name || '').trim();
  if (name && username && name.toLowerCase() !== username.toLowerCase()) {
    return `${name} (${username})`;
  }
  return username || name || fallbackUserId;
}

export interface TicketRow {
  id: string;
  ticket_code: string;
  user_id: string | null;
  category: TicketCategory;
  status: TicketStatus;
  priority: TicketPriority;
  subject: string;
  description: string;
  reason_code: string | null;
  order_id: string | null;
  order_item_id: string | null;
  delivered_item_id: string | null;
  bank_inbox_id: string | null;
  supplier_id: string | null;
  resolution_action: TicketResolutionAction | null;
  resolution_note: string | null;
  resolution_credit_vnd: number;
  resolution_idempotency_key: string | null;
  supplier_claim_status: SupplierClaimStatus;
  supplier_recovered_vnd: number;
  resolved_by: string | null;
  resolved_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface CreateTicketResult {
  ok: boolean;
  error?: string;
  statusCode?: 400 | 403 | 404 | 409;
  ticket?: TicketRow;
}

/**
 * Tạo ticket mới cho khách (bảo hành từng đơn vị hàng hoặc hỗ trợ chung).
 * Kiểm tra quyền sở hữu, thời hạn bảo hành và giới hạn tối đa 1 yêu cầu bảo hành đang mở cho mỗi đơn vị hàng.
 */
export async function createCustomerTicket(
  env: Env,
  params: {
    userId: string;
    category: 'warranty_claim' | 'general_support';
    subject: string;
    description: string;
    reasonCode?: string;
    orderId?: string | null;
    deliveredItemId?: string | null;
    nowMs?: number;
  },
): Promise<CreateTicketResult> {
  const db = env.DB;
  const nowMs = params.nowMs ?? Date.now();
  let orderId = params.orderId ?? null;
  let orderItemId: string | null = null;
  let supplierId: string | null = null;
  let orderCode: string | null = null;
  let productName: string | null = null;
  let customerInputValue: string | null = null;
  let orderCustomerNote: string | null = null;

  if (params.category === 'warranty_claim') {
    if (!params.deliveredItemId) {
      return { ok: false, error: 'Warranty claim requires deliveredItemId', statusCode: 400 };
    }
    const unit = await db
      .prepare(
        `SELECT di.*, o.user_id AS owner_id, o.order_code AS order_code,
                o.customer_note AS order_customer_note,
                oi.product_name AS product_name,
                oi.customer_input_value AS customer_input_value
         FROM delivered_items di
         JOIN orders o ON o.id = di.order_id
         JOIN order_items oi ON oi.id = di.order_item_id
         WHERE di.id = ?1`,
      )
      .bind(params.deliveredItemId)
      .first<
        DeliveredItemRow & {
          owner_id: string;
          order_code: string;
          order_customer_note: string | null;
          product_name: string;
          customer_input_value: string | null;
        }
      >();

    if (!unit) {
      return { ok: false, error: 'Delivered unit not found', statusCode: 404 };
    }
    if (unit.owner_id !== params.userId) {
      return { ok: false, error: 'You do not own this delivered item', statusCode: 403 };
    }
    if (unit.status !== 'active') {
      return { ok: false, error: 'This unit is no longer eligible for warranty claim', statusCode: 409 };
    }
    if (!isWarrantyEligible(unit.warranty_type, unit.warranty_expires_at, nowMs)) {
      return { ok: false, error: 'Warranty period has expired for this item', statusCode: 400 };
    }

    orderId = unit.order_id;
    orderItemId = unit.order_item_id;
    supplierId = unit.supplier_id;
    orderCode = unit.order_code;
    productName = unit.product_name;
    customerInputValue = unit.customer_input_value;
    orderCustomerNote = unit.order_customer_note;
  } else if (orderId) {
    const ownedOrder = await db
      .prepare('SELECT order_code, customer_note FROM orders WHERE id = ?1 AND user_id = ?2')
      .bind(orderId, params.userId)
      .first<{ order_code: string; customer_note: string | null }>();
    if (ownedOrder) {
      orderCode = ownedOrder.order_code;
      orderCustomerNote = ownedOrder.customer_note;
    }
  }

  const ticketId = createId('tkt');
  const ticketCode = createDisplayCode('TKT');
  try {
    await db
      .prepare(
        `INSERT INTO tickets (
          id, ticket_code, user_id, category, status, priority, subject, description,
          reason_code, order_id, order_item_id, delivered_item_id, supplier_id,
          created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, 'open', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)`,
      )
      .bind(
        ticketId,
        ticketCode,
        params.userId,
        params.category,
        params.category === 'warranty_claim' ? 'high' : 'normal',
        params.subject.trim(),
        params.description.trim(),
        params.reasonCode?.trim() ?? null,
        orderId,
        orderItemId,
        params.deliveredItemId ?? null,
        supplierId,
        nowMs,
      )
      .run();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('UNIQUE') || msg.includes('idx_one_open_warranty_per_item')) {
      return {
        ok: false,
        error: 'An open warranty claim already exists for this item',
        statusCode: 409,
      };
    }
    throw error;
  }

  await db
    .prepare(
      `INSERT INTO ticket_messages (id, ticket_id, author_id, author_role, body, created_at)
       VALUES (?1, ?2, ?3, 'customer', ?4, ?5)`,
    )
    .bind(createId('msg'), ticketId, params.userId, params.description.trim(), nowMs)
    .run();

  const ticket = await db
    .prepare('SELECT * FROM tickets WHERE id = ?1')
    .bind(ticketId)
    .first<TicketRow>();

  const customer = await db
    .prepare('SELECT username, displayUsername, name FROM user WHERE id = ?1')
    .bind(params.userId)
    .first<{ username: string | null; displayUsername: string | null; name: string | null }>();
  const customerLabel = formatCustomerLabel(customer, params.userId);
  const subjectText = params.subject.trim();
  const descriptionText = params.description.trim();
  const reasonLabel = formatTicketReason(params.reasonCode);
  const isWarranty = params.category === 'warranty_claim';

  const alertFields: TelegramAlertField[] = [
    { label: 'Mã ticket', value: ticketCode, code: true },
    { label: 'Khách hàng', value: customerLabel },
    { label: 'Phân loại', value: isWarranty ? 'Yêu cầu bảo hành' : 'Hỗ trợ chung' },
    { label: 'Mức ưu tiên', value: isWarranty ? 'Cao' : 'Bình thường' },
    ...(orderCode ? [{ label: 'Mã đơn', value: orderCode, code: true }] : []),
    ...(productName ? [{ label: 'Sản phẩm', value: productName }] : []),
    ...(customerInputValue?.trim()
      ? [{ label: 'Thông tin đơn', value: customerInputValue, multiline: true }]
      : []),
    ...(orderCustomerNote?.trim()
      ? [{ label: 'Ghi chú đơn', value: orderCustomerNote, multiline: true }]
      : []),
    ...(reasonLabel ? [{ label: 'Lý do', value: reasonLabel }] : []),
    { label: 'Tiêu đề', value: subjectText },
  ];
  const usedChars = alertFields.reduce(
    (sum, field) => sum + field.label.length + field.value.length + 6,
    120,
  );
  const descriptionBudget = Math.max(500, Math.min(3000, 3950 - usedChars));
  alertFields.push({
    label: isWarranty ? 'Mô tả lỗi' : 'Nội dung',
    value: descriptionText,
    maxLength: descriptionBudget,
    multiline: true,
  });

  await sendStructuredAdminAlert(env, {
    icon: '🎫',
    title: isWarranty ? 'TICKET BẢO HÀNH MỚI' : 'TICKET HỖ TRỢ MỚI',
    fields: alertFields,
    action: 'Phản hồi khách',
    actionLabel: 'Quản trị → Ticket',
    actionPath: '/admin/tickets',
    context: { ticketId, category: params.category },
  });

  return { ok: true, ticket: ticket! };
}

/**
 * Lưu ảnh bằng chứng ticket vào Cloudflare KV riêng tư sau khi xác thực quyền sở hữu, định dạng ảnh và giới hạn 5MB.
 */
export async function uploadTicketAttachment(
  env: Env,
  params: {
    ticketId: string;
    userId: string;
    userRole: UserRole;
    fileName: string;
    contentType: string;
    bytes: Uint8Array;
    nowMs?: number;
  },
): Promise<{ ok: boolean; error?: string; statusCode?: 400 | 403 | 404; attachment?: Record<string, unknown> }> {
  const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id = ?1')
    .bind(params.ticketId)
    .first<TicketRow>();
  if (!ticket) {
    return { ok: false, error: 'Ticket not found', statusCode: 404 };
  }
  if (params.userRole !== 'admin' && ticket.user_id !== params.userId) {
    return { ok: false, error: 'Forbidden', statusCode: 403 };
  }
  if (!ALLOWED_IMAGE_TYPES.has(params.contentType)) {
    return { ok: false, error: 'Only PNG, JPEG, or WebP images are allowed', statusCode: 400 };
  }
  if (params.bytes.byteLength === 0 || params.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    return { ok: false, error: 'Attachment size must be between 1 byte and 5 MB', statusCode: 400 };
  }

  const attachmentId = createId('att');
  const safeName = params.fileName.replace(/[^\w.-]/g, '_').slice(0, 120) || 'evidence.png';
  const storageKey = `tickets/${params.ticketId}/${attachmentId}-${safeName}`;
  const payload = params.bytes.buffer.slice(
    params.bytes.byteOffset,
    params.bytes.byteOffset + params.bytes.byteLength,
  ) as ArrayBuffer;
  await env.TICKET_MEDIA.put(storageKey, payload, {
    metadata: { contentType: params.contentType, fileName: safeName },
  });

  const nowMs = params.nowMs ?? Date.now();
  await env.DB.prepare(
    `INSERT INTO ticket_attachments (
      id, ticket_id, uploaded_by, file_name, content_type, size_bytes, storage_key, created_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  )
    .bind(attachmentId, params.ticketId, params.userId, safeName, params.contentType, params.bytes.byteLength, storageKey, nowMs)
    .run();

  if (params.userRole !== 'admin') {
    const customer = await env.DB.prepare(
      'SELECT username, displayUsername, name FROM user WHERE id = ?1',
    )
      .bind(params.userId)
      .first<{ username: string | null; displayUsername: string | null; name: string | null }>();
    const customerLabel = formatCustomerLabel(customer, params.userId);
    await sendStructuredAdminPhotoAlert(env, {
      icon: '🖼️',
      title: 'ẢNH ĐÍNH KÈM TICKET',
      fields: [
        { label: 'Mã ticket', value: ticket.ticket_code, code: true },
        { label: 'Khách hàng', value: customerLabel },
        { label: 'Tiêu đề', value: ticket.subject, maxLength: 200 },
        { label: 'Tệp', value: safeName, code: true, maxLength: 120 },
      ],
      action: 'Xem chi tiết',
      actionLabel: 'Quản trị → Ticket',
      actionPath: '/admin/tickets',
      bytes: payload,
      fileName: safeName,
      contentType: params.contentType,
      context: { ticketId: params.ticketId, attachmentId },
    });
  }

  return {
    ok: true,
    attachment: {
      id: attachmentId,
      ticketId: params.ticketId,
      fileName: safeName,
      contentType: params.contentType,
      sizeBytes: params.bytes.byteLength,
      createdAt: nowMs,
    },
  };
}

/**
 * Đọc ảnh bằng chứng từ Cloudflare KV riêng tư; từ chối 403 nếu khách A truy cập ảnh của khách B.
 */
export async function getTicketAttachment(
  env: Env,
  params: {
    ticketId: string;
    attachmentId: string;
    requesterId: string;
    requesterRole: UserRole;
  },
): Promise<{ ok: boolean; statusCode?: 403 | 404; error?: string; data?: ArrayBuffer; contentType?: string; fileName?: string }> {
  const ticket = await env.DB.prepare('SELECT user_id FROM tickets WHERE id = ?1')
    .bind(params.ticketId)
    .first<{ user_id: string | null }>();
  if (!ticket) {
    return { ok: false, statusCode: 404, error: 'Ticket not found' };
  }
  if (params.requesterRole !== 'admin' && ticket.user_id !== params.requesterId) {
    return { ok: false, statusCode: 403, error: 'Forbidden' };
  }

  const row = await env.DB.prepare(
    'SELECT file_name, content_type, storage_key FROM ticket_attachments WHERE id = ?1 AND ticket_id = ?2',
  )
    .bind(params.attachmentId, params.ticketId)
    .first<{ file_name: string; content_type: string; storage_key: string }>();
  if (!row) {
    return { ok: false, statusCode: 404, error: 'Attachment not found' };
  }

  const data = await env.TICKET_MEDIA.get(row.storage_key, { type: 'arrayBuffer' });
  if (!data) {
    return { ok: false, statusCode: 404, error: 'Attachment object missing in storage' };
  }

  return {
    ok: true,
    data,
    contentType: row.content_type,
    fileName: row.file_name,
  };
}

export interface ResolveTicketInput {
  ticketId: string;
  adminId: string;
  action: TicketResolutionAction;
  resolutionNote: string;
  replacementPayloads?: string[];
  creditVnd?: number;
  supplierClaimStatus?: SupplierClaimStatus;
  supplierRecoveredVnd?: number;
  nowMs?: number;
}

export interface ResolveTicketResult {
  ok: boolean;
  error?: string;
  statusCode?: 400 | 404 | 409;
  ticket?: TicketRow;
  replacedItemId?: string | null;
  creditedVnd?: number;
}

/**
 * Xử lý đóng ticket nguyên tử của admin (đổi hàng giữ nguyên hạn bảo hành, giao tay,
 * cộng ví thủ công 1 lần duy nhất hoặc từ chối có lý do).
 * Chống 2 admin xử lý/cộng tiền đồng thời bằng conditional UPDATE và resolution_idempotency_key.
 */
export async function resolveTicket(
  env: Env,
  input: ResolveTicketInput,
): Promise<ResolveTicketResult> {
  const db = env.DB;
  const nowMs = input.nowMs ?? Date.now();
  const note = input.resolutionNote.trim();
  if (!note) {
    return { ok: false, error: 'Resolution note is required', statusCode: 400 };
  }

  const existing = await db
    .prepare('SELECT * FROM tickets WHERE id = ?1')
    .bind(input.ticketId)
    .first<TicketRow>();
  if (!existing) {
    return { ok: false, error: 'Ticket not found', statusCode: 404 };
  }
  if (existing.status !== 'open' && existing.status !== 'in_progress') {
    return { ok: false, error: 'Ticket has already been resolved or rejected', statusCode: 409 };
  }

  if (input.action === 'manual_wallet_credit') {
    if (!existing.user_id) {
      return { ok: false, error: 'Target user is required for manual wallet credit', statusCode: 400 };
    }
    if (!Number.isInteger(input.creditVnd) || (input.creditVnd ?? 0) <= 0) {
      return { ok: false, error: 'Valid positive creditVnd is required', statusCode: 400 };
    }
  }

  if ((input.action === 'replace_manual' || input.action === 'manual_fulfill') && (!input.replacementPayloads || input.replacementPayloads.length === 0)) {
    return { ok: false, error: 'At least one delivery payload is required', statusCode: 400 };
  }

  const nextStatus: TicketStatus = input.action === 'reject' ? 'rejected' : 'resolved';
  const resolutionKey = `ticket_res_${input.ticketId}`;

  // Bước 1: Chiếm quyền đóng ticket nguyên tử để 2 admin không bao giờ thực thi trùng.
  const locked = await db
    .prepare(
      `UPDATE tickets
       SET status = ?1,
           resolution_action = ?2,
           resolution_note = ?3,
           resolution_credit_vnd = ?4,
           resolution_idempotency_key = ?5,
           supplier_claim_status = COALESCE(?6, supplier_claim_status),
           supplier_recovered_vnd = COALESCE(?7, supplier_recovered_vnd),
           resolved_by = ?8,
           resolved_at = ?9,
           updated_at = ?9
       WHERE id = ?10
         AND status IN ('open', 'in_progress')
         AND resolution_idempotency_key IS NULL
       RETURNING id`,
    )
    .bind(
      nextStatus,
      input.action,
      note,
      input.action === 'manual_wallet_credit' ? (input.creditVnd ?? 0) : 0,
      resolutionKey,
      input.supplierClaimStatus ?? null,
      input.supplierRecoveredVnd ?? null,
      input.adminId,
      nowMs,
      input.ticketId,
    )
    .first<{ id: string }>();

  if (!locked) {
    return { ok: false, error: 'Ticket was already resolved concurrently', statusCode: 409 };
  }

  let replacedItemId: string | null = null;
  let creditedVnd = 0;

  // Bước 2: Thực thi hành động tương ứng sau khi đã khóa thành công ticket.
  if ((input.action === 'replace_from_stock' || input.action === 'replace_manual') && existing.delivered_item_id) {
    const oldUnit = await db
      .prepare('SELECT * FROM delivered_items WHERE id = ?1')
      .bind(existing.delivered_item_id)
      .first<DeliveredItemRow>();

    if (oldUnit) {
      let encryptedPayload: string | null = null;
      let costVnd = 0;
      let sourceType: 'replacement_stock' | 'replacement_manual' = 'replacement_manual';

      if (input.action === 'replace_from_stock') {
        const orderItem = await db
          .prepare('SELECT product_id FROM order_items WHERE id = ?1')
          .bind(oldUnit.order_item_id)
          .first<{ product_id: string }>();
        if (orderItem) {
          const stock = await db
            .prepare(
              `UPDATE stock_items
               SET status = 'sold', order_item_id = ?1, sold_at = ?2
               WHERE id = (
                 SELECT id FROM stock_items
                 WHERE product_id = ?3 AND status = 'available'
                 ORDER BY created_at ASC LIMIT 1
               )
               RETURNING id, payload_encrypted, cost_vnd`,
            )
            .bind(oldUnit.order_item_id, nowMs, orderItem.product_id)
            .first<{ id: string; payload_encrypted: string; cost_vnd: number }>();
          if (stock) {
            encryptedPayload = stock.payload_encrypted;
            costVnd = stock.cost_vnd;
            sourceType = 'replacement_stock';
          }
        }
      } else {
        encryptedPayload = await encryptSecret(input.replacementPayloads![0], env.DELIVERY_KEY);
      }

      if (encryptedPayload) {
        replacedItemId = createId('dlv');
        await db
          .prepare(
            `INSERT INTO delivered_items (
              id, order_id, order_item_id, payload_encrypted, source_type,
              supplier_id, cost_vnd, status, warranty_type, warranty_expires_at,
              delivered_at, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8, ?9, ?10, ?10)`,
          )
          .bind(
            replacedItemId,
            oldUnit.order_id,
            oldUnit.order_item_id,
            encryptedPayload,
            sourceType,
            oldUnit.supplier_id,
            costVnd,
            oldUnit.warranty_type,
            oldUnit.warranty_expires_at,
            nowMs,
          )
          .run();

        await db
          .prepare(
            `UPDATE delivered_items
             SET status = 'replaced', replaced_by_item_id = ?1
             WHERE id = ?2`,
          )
          .bind(replacedItemId, oldUnit.id)
          .run();
      }
    }
  } else if (input.action === 'manual_fulfill' && existing.order_item_id && input.replacementPayloads) {
    const item = await db
      .prepare('SELECT * FROM order_items WHERE id = ?1')
      .bind(existing.order_item_id)
      .first<OrderItemRow>();
    if (item) {
      const expiresAt = item.warranty_type === 'days'
        ? nowMs + item.warranty_duration * 24 * 60 * 60 * 1000
        : item.warranty_type === 'months'
          ? (() => {
              const d = new Date(nowMs);
              d.setUTCMonth(d.getUTCMonth() + item.warranty_duration);
              return d.getTime();
            })()
          : null;

      for (const payload of input.replacementPayloads) {
        const encrypted = await encryptSecret(payload, env.DELIVERY_KEY);
        await db
          .prepare(
            `INSERT INTO delivered_items (
              id, order_id, order_item_id, payload_encrypted, source_type,
              cost_vnd, status, warranty_type, warranty_expires_at, delivered_at, created_at
            ) VALUES (?1, ?2, ?3, ?4, 'manual', ?5, 'active', ?6, ?7, ?8, ?8)`,
          )
          .bind(
            createId('dlv'),
            item.order_id,
            item.id,
            encrypted,
            item.unit_cost_vnd,
            item.warranty_type,
            expiresAt,
            nowMs,
          )
          .run();
      }

      await db
        .prepare(
          `UPDATE order_items
           SET delivered_quantity = (
             SELECT COUNT(*) FROM delivered_items WHERE order_item_id = ?1 AND status = 'active'
           ), updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(item.id, nowMs)
        .run();

      await db
        .prepare(
          `UPDATE orders
           SET status = CASE
             WHEN (SELECT SUM(delivered_quantity) FROM order_items WHERE order_id = ?1) >= (SELECT SUM(quantity) FROM order_items WHERE order_id = ?1)
               THEN 'delivered'
             ELSE 'partial'
           END,
           delivered_at = COALESCE(delivered_at, ?2),
           updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(item.order_id, nowMs)
        .run();
    }
  } else if (input.action === 'manual_wallet_credit') {
    const credit = await creditWalletAtomic(db, {
      userId: existing.user_id!,
      amountVnd: input.creditVnd!,
      entryType: 'admin_credit',
      referenceType: 'ticket',
      referenceId: existing.id,
      idempotencyKey: `ticket_credit_${existing.id}`,
      note: `Admin ticket resolution ${existing.ticket_code}: ${note}`,
      createdBy: input.adminId,
      nowMs,
    });
    creditedVnd = credit.replayed ? 0 : input.creditVnd!;
  }

  await db
    .prepare(
      `INSERT INTO ticket_messages (id, ticket_id, author_id, author_role, body, created_at)
       VALUES (?1, ?2, ?3, 'admin', ?4, ?5)`,
    )
    .bind(createId('msg'), input.ticketId, input.adminId, note, nowMs)
    .run();

  await recordAuditLog(db, {
    actorId: input.adminId,
    actorRole: 'admin',
    severity: 'info',
    action: `ticket_${nextStatus}`,
    entityType: 'ticket',
    entityId: input.ticketId,
    metadata: {
      ticketCode: existing.ticket_code,
      action: input.action,
      replacedItemId,
      creditedVnd,
      note,
    },
    nowMs,
  });

  const updated = await db
    .prepare('SELECT * FROM tickets WHERE id = ?1')
    .bind(input.ticketId)
    .first<TicketRow>();

  if (existing.order_id && (replacedItemId || input.action === 'manual_fulfill')) {
    await notifyCustomerOrderUpdate(env, existing.order_id, {
      heading: '🛡️ <b>ĐÃ XỬ LÝ TICKET &amp; CẬP NHẬT ĐƠN HÀNG</b>',
      note,
      nowMs,
    });
  }
  if (creditedVnd > 0 && existing.user_id) {
    const balanceAfterVnd = await getWalletBalance(db, existing.user_id);
    await notifyCustomerWalletCredit(env, {
      userId: existing.user_id,
      amountVnd: creditedVnd,
      balanceAfterVnd,
      note: `Xử lý ticket ${existing.ticket_code}: ${note}`,
      nowMs,
    });
  }

  return { ok: true, ticket: updated!, replacedItemId, creditedVnd };
}

/**
 * Thống kê tỷ lệ lỗi và chi phí bảo hành thực tế (sau khi trừ tiền thu hồi từ NCC) theo từng NCC.
 */
export async function getSupplierWarrantyAnalytics(db: D1Database) {
  const rows = await db
    .prepare(
      `SELECT s.id, s.code, s.name, s.balance_vnd, s.low_balance_threshold_vnd, s.is_active,
              COUNT(DISTINCT di.id) AS total_delivered,
              COUNT(DISTINCT CASE WHEN t.category = 'warranty_claim' THEN t.id END) AS warranty_claims,
              COALESCE(SUM(DISTINCT t.resolution_credit_vnd), 0) AS warranty_credit_vnd,
              COALESCE(SUM(DISTINCT t.supplier_recovered_vnd), 0) AS recovered_vnd
       FROM suppliers s
       LEFT JOIN delivered_items di ON di.supplier_id = s.id AND di.source_type = 'supplier'
       LEFT JOIN tickets t ON t.supplier_id = s.id AND t.category = 'warranty_claim'
       GROUP BY s.id, s.code, s.name, s.balance_vnd, s.low_balance_threshold_vnd, s.is_active
       ORDER BY s.name ASC`,
    )
    .all<{
      id: string;
      code: string;
      name: string;
      balance_vnd: number;
      low_balance_threshold_vnd: number;
      is_active: number;
      total_delivered: number;
      warranty_claims: number;
      warranty_credit_vnd: number;
      recovered_vnd: number;
    }>();

  return rows.results.map((row) => ({
    supplierId: row.id,
    code: row.code,
    name: row.name,
    balanceVnd: row.balance_vnd,
    lowBalanceThresholdVnd: row.low_balance_threshold_vnd,
    isActive: row.is_active === 1,
    totalDelivered: row.total_delivered,
    warrantyClaims: row.warranty_claims,
    defectRatePct:
      row.total_delivered > 0
        ? Math.round((row.warranty_claims / row.total_delivered) * 10000) / 100
        : 0,
    warrantyCreditVnd: row.warranty_credit_vnd,
    recoveredVnd: row.recovered_vnd,
    netWarrantyCostVnd: Math.max(0, row.warranty_credit_vnd - row.recovered_vnd),
  }));
}
