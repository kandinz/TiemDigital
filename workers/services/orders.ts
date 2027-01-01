import type { Env, FulfillmentMode, OrderStatus, PaymentMethod, WarrantyType } from '../types.ts';
import { createDisplayCode, createId } from '../lib/ids.ts';
import { decryptSecret } from '../lib/crypto.ts';
import { calculateWarrantyExpiresAt, computeRemainingWarrantyDays } from '../lib/warranty.ts';
import { sendStructuredAdminAlert } from './notifications.ts';
import { notifyCustomerOrderUpdate } from './telegramBroadcast.ts';
import {
  buildVietQrUrl,
  PaymentRefusedError,
  releasePayment,
  reservePayment,
  savePaymentIntent,
  type PaymentIntentRow,
  type ReservedPayment,
} from './payments.ts';
import { countCoveredUnits, purchaseFromOffers } from './suppliers.ts';
import { debitWalletAtomic } from './wallet.ts';

export interface OrderRow {
  id: string;
  order_code: string;
  user_id: string;
  status: OrderStatus;
  payment_method: PaymentMethod;
  payment_status: 'unpaid' | 'paid';
  total_vnd: number;
  cost_total_vnd: number;
  idempotency_key: string;
  customer_note: string;
  fulfillment_due: number;
  paid_at: number | null;
  delivered_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface OrderItemRow {
  id: string;
  order_id: string;
  product_id: string;
  variant_id: string | null;
  variant_name: string;
  product_name: string;
  fulfillment_mode: FulfillmentMode;
  quantity: number;
  delivered_quantity: number;
  unit_price_vnd: number;
  unit_cost_vnd: number;
  warranty_type: WarrantyType;
  warranty_duration: number;
  warranty_terms: string;
  customer_input_value: string | null;
}

export interface DeliveredItemRow {
  id: string;
  order_id: string;
  order_item_id: string;
  payload_encrypted: string;
  source_type: string;
  supplier_id: string | null;
  supplier_purchase_id: string | null;
  cost_vnd: number;
  status: 'active' | 'replaced' | 'revoked';
  replaced_by_item_id: string | null;
  warranty_type: WarrantyType;
  warranty_expires_at: number | null;
  delivered_at: number;
}

export interface CreateOrderResult {
  ok: boolean;
  error?: string;
  statusCode?: 400 | 402 | 403 | 404 | 409 | 503;
  order?: OrderRow;
  paymentIntent?: PaymentIntentRow | null;
  replayed?: boolean;
}

async function createOrderFulfillmentTicket(
  db: D1Database,
  params: {
    userId: string;
    orderId: string;
    orderItemId: string;
    subject: string;
    description: string;
    priority: 'normal' | 'high';
    nowMs: number;
  },
): Promise<{ id: string; code: string }> {
  const ticketId = createId('tkt');
  const ticketCode = createDisplayCode('TKT');
  await db
    .prepare(
      `INSERT INTO tickets (
        id, ticket_code, user_id, category, status, priority, subject, description,
        order_id, order_item_id, created_at, updated_at
      ) VALUES (?1, ?2, ?3, 'fulfillment_issue', 'open', ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
    )
    .bind(
      ticketId,
      ticketCode,
      params.userId,
      params.priority,
      params.subject,
      params.description,
      params.orderId,
      params.orderItemId,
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

  return { id: ticketId, code: ticketCode };
}

/** Ghi lại số món đã giao của một dòng đơn theo đúng danh sách hàng đã giao. */
async function refreshDeliveredQuantity(db: D1Database, orderItemId: string, nowMs: number): Promise<void> {
  await db
    .prepare(
      `UPDATE order_items
       SET delivered_quantity = (
         SELECT COUNT(*) FROM delivered_items WHERE order_item_id = ?1 AND status = 'active'
       ), updated_at = ?2
       WHERE id = ?1`,
    )
    .bind(orderItemId, nowMs)
    .run();
}

async function recalculateOrderStatus(db: D1Database, orderId: string, nowMs: number): Promise<OrderStatus> {
  const totals = await db
    .prepare(
      `SELECT SUM(quantity) AS total_qty, SUM(delivered_quantity) AS delivered_qty
       FROM order_items
       WHERE order_id = ?1`,
    )
    .bind(orderId)
    .first<{ total_qty: number; delivered_qty: number }>();

  const costRow = await db
    .prepare(
      `SELECT COALESCE(SUM(cost_vnd), 0) AS total_cost
       FROM delivered_items
       WHERE order_id = ?1 AND status != 'revoked'`,
    )
    .bind(orderId)
    .first<{ total_cost: number }>();

  const totalQty = totals?.total_qty ?? 0;
  const deliveredQty = totals?.delivered_qty ?? 0;
  let nextStatus: OrderStatus = 'preparing';
  if (totalQty > 0 && deliveredQty >= totalQty) {
    nextStatus = 'delivered';
  } else if (deliveredQty > 0) {
    nextStatus = 'partial';
  }

  await db
    .prepare(
      `UPDATE orders
       SET status = ?1,
           cost_total_vnd = ?2,
           delivered_at = CASE WHEN ?1 = 'delivered' THEN COALESCE(delivered_at, ?3) ELSE delivered_at END,
           updated_at = ?3
       WHERE id = ?4`,
    )
    .bind(nextStatus, costRow?.total_cost ?? 0, nowMs, orderId)
    .run();

  return nextStatus;
}

/**
 * Thực thi xuất kho riêng, mua đa NCC hoặc tạo hàng chờ giao tay cho đơn hàng đã thanh toán.
 * Gọi lại được nhiều lần: chỉ giao phần chưa giao và không đang chờ NCC.
 */
export async function fulfillOrder(env: Env, orderId: string, nowMs: number = Date.now()): Promise<OrderStatus> {
  const db = env.DB;
  const order = await db
    .prepare('SELECT * FROM orders WHERE id = ?1')
    .bind(orderId)
    .first<OrderRow>();
  if (!order || order.payment_status !== 'paid') {
    throw new Error(`Order ${orderId} is missing or unpaid`);
  }

  const itemsRes = await db
    .prepare('SELECT * FROM order_items WHERE order_id = ?1')
    .bind(orderId)
    .all<OrderItemRow>();

  const deferredAlerts: Array<Parameters<typeof sendStructuredAdminAlert>[1]> = [];

  for (const item of itemsRes.results) {
    const covered = await countCoveredUnits(db, item.id);
    let remaining = Math.max(0, item.quantity - covered.delivered - covered.inFlight);
    if (remaining === 0) {
      await refreshDeliveredQuantity(db, item.id, nowMs);
      continue;
    }

    // Bước 1: Nếu hỗ trợ kho riêng, xuất các mã available nguyên tử và tính hạn bảo hành.
    if (item.fulfillment_mode === 'stock' || item.fulfillment_mode === 'stock_then_supplier') {
      const expiresAt = calculateWarrantyExpiresAt(item.warranty_type, item.warranty_duration, nowMs);
      let stockDelivered = 0;

      for (let i = 0; i < remaining; i += 1) {
        const claimed = await db
          .prepare(
            `UPDATE stock_items
             SET status = 'sold', order_item_id = ?1, sold_at = ?2
             WHERE id = (
               SELECT id FROM stock_items
               WHERE product_id = ?3 AND status = 'available'
               ORDER BY created_at ASC
               LIMIT 1
             )
             RETURNING id, payload_encrypted, cost_vnd`,
          )
          .bind(item.id, nowMs, item.product_id)
          .first<{ id: string; payload_encrypted: string; cost_vnd: number }>();

        if (!claimed) {
          break;
        }

        const deliveredId = createId('dlv');
        await db
          .prepare(
            `INSERT INTO delivered_items (
              id, order_id, order_item_id, payload_encrypted, source_type,
              cost_vnd, status, warranty_type, warranty_expires_at, delivered_at, created_at
            ) VALUES (?1, ?2, ?3, ?4, 'stock', ?5, 'active', ?6, ?7, ?8, ?8)`,
          )
          .bind(
            deliveredId,
            orderId,
            item.id,
            claimed.payload_encrypted,
            claimed.cost_vnd,
            item.warranty_type,
            expiresAt,
            nowMs,
          )
          .run();

        await db
          .prepare('UPDATE stock_items SET delivered_item_id = ?1 WHERE id = ?2')
          .bind(deliveredId, claimed.id)
          .run();

        stockDelivered += 1;
      }

      remaining -= stockDelivered;

      const prod = await db
        .prepare('SELECT low_stock_threshold, name FROM products WHERE id = ?1')
        .bind(item.product_id)
        .first<{ low_stock_threshold: number; name: string }>();
      const stockCountRow = await db
        .prepare(`SELECT COUNT(*) AS cnt FROM stock_items WHERE product_id = ?1 AND status = 'available'`)
        .bind(item.product_id)
        .first<{ cnt: number }>();
      if (prod && prod.low_stock_threshold > 0 && (stockCountRow?.cnt ?? 0) <= prod.low_stock_threshold) {
        deferredAlerts.push({
          icon: '⚠️',
          title: 'KHO RIÊNG SẮP HẾT HÀNG',
          fields: [
            { label: 'Sản phẩm', value: prod.name },
            {
              label: 'Còn lại',
              value: `${stockCountRow?.cnt ?? 0} mã (ngưỡng báo: ${prod.low_stock_threshold})`,
            },
          ],
          action: 'Nhập thêm kho',
          actionLabel: 'Quản trị → Kho hàng',
          actionPath: '/admin/stock',
        });
      }
    }

    // Bước 2: Phần thiếu chuyển sang NCC hoặc tạo ticket giao tay / hết kho.
    if (remaining > 0) {
      if (item.fulfillment_mode === 'supplier' || item.fulfillment_mode === 'stock_then_supplier') {
        await purchaseFromOffers(env, {
          userId: order.user_id,
          orderItem: {
            id: item.id,
            order_id: item.order_id,
            order_code: order.order_code,
            product_id: item.product_id,
            product_name: item.product_name,
            unit_price_vnd: item.unit_price_vnd,
            warranty_type: item.warranty_type,
            warranty_duration: item.warranty_duration,
            customer_input_value: item.customer_input_value,
          },
          quantityNeeded: remaining,
          nowMs,
        });
      } else if (item.fulfillment_mode === 'manual') {
        const inputInfo = item.customer_input_value
          ? ` Thông tin khách nhập: ${item.customer_input_value}.`
          : '';
        const ticket = await createOrderFulfillmentTicket(db, {
          userId: order.user_id,
          orderId,
          orderItemId: item.id,
          priority: 'normal',
          subject: `Giao tay đơn ${order.order_code}: ${item.product_name} (x${remaining})`,
          description: `Đơn hàng ${order.order_code} đã thanh toán, cần admin thực hiện giao tay ${remaining} sản phẩm ${item.product_name}.${inputInfo}`,
          nowMs,
        });
        deferredAlerts.push({
          icon: '📦',
          title: 'ĐƠN GIAO TAY MỚI',
          fields: [
            { label: 'Mã đơn', value: order.order_code, code: true },
            { label: 'Sản phẩm', value: item.product_name },
            { label: 'Số lượng', value: String(remaining) },
            ...(item.customer_input_value
              ? [{ label: 'Khách nhập', value: item.customer_input_value, multiline: true }]
              : []),
            ...(order.customer_note.trim()
              ? [{ label: 'Ghi chú đơn', value: order.customer_note, multiline: true }]
              : []),
            { label: 'Ticket', value: ticket.code, code: true },
          ],
          action: 'Thực hiện giao hàng',
          actionLabel: 'Quản trị → Đơn hàng',
          actionPath: '/admin/orders',
        });
      } else {
        const ticket = await createOrderFulfillmentTicket(db, {
          userId: order.user_id,
          orderId,
          orderItemId: item.id,
          priority: 'high',
          subject: `Hết kho giao ${remaining} sản phẩm ${item.product_name} (đơn ${order.order_code})`,
          description: `Kho riêng không đủ hàng để giao ${remaining} sản phẩm ${item.product_name}. Hệ thống không tự hoàn tiền; admin vui lòng bổ sung kho hoặc xử lý ticket.`,
          nowMs,
        });
        deferredAlerts.push({
          icon: '🚨',
          title: 'HẾT KHO RIÊNG KHI GIAO ĐƠN',
          fields: [
            { label: 'Mã đơn', value: order.order_code, code: true },
            { label: 'Sản phẩm', value: item.product_name },
            { label: 'Còn thiếu', value: String(remaining) },
            { label: 'Ticket', value: ticket.code, code: true },
          ],
          action: 'Nhập thêm kho hoặc xử lý',
          actionLabel: 'Quản trị → Ticket',
          actionPath: '/admin/tickets',
          buttons: [[{ text: '🔄 Thử giao lại đơn', callback_data: `or:${orderId}` }]],
        });
      }
    }

    await refreshDeliveredQuantity(db, item.id, nowMs);
  }

  const finalStatus = await recalculateOrderStatus(db, orderId, nowMs);
  for (const alert of deferredAlerts) {
    await sendStructuredAdminAlert(env, alert);
  }
  return finalStatus;
}

const FULFILLMENT_GRACE_WINDOW_MS = 15_000;

export interface OrderFulfillmentReadiness {
  orderStatus: OrderStatus | null;
  fulfillmentReady: boolean;
}

/**
 * Chạy giao một đơn đã chiếm cờ fulfillment_due, bắt lỗi và gửi cảnh báo admin để không làm hỏng request gọi vào.
 */
async function executePaidOrderFulfillment(
  env: Env,
  order: { id: string; order_code: string },
  nowMs?: number,
): Promise<OrderStatus | null> {
  try {
    const status = await fulfillOrder(env, order.id, nowMs);
    await notifyCustomerOrderUpdate(env, order.id, {
      heading: '✅ <b>THANH TOÁN &amp; GIAO HÀNG</b>',
      nowMs,
    });
    return status;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('Paid order was not delivered', { orderId: order.id, error: detail });
    await sendStructuredAdminAlert(env, {
      icon: '🚨',
      title: 'LỖI GIAO ĐƠN ĐÃ THANH TOÁN',
      fields: [
        { label: 'Mã đơn', value: order.order_code, code: true },
        { label: 'Trạng thái', value: 'Đã nhận tiền nhưng giao hàng lỗi' },
        { label: 'Chi tiết lỗi', value: detail.slice(0, 300) },
      ],
      action: 'Kiểm tra và xử lý đơn',
      actionLabel: 'Quản trị → Đơn hàng',
      actionPath: '/admin/orders',
      buttons: [[{ text: '🔄 Thử giao lại đơn', callback_data: `or:${order.id}` }]],
    });
    return null;
  }
}

/**
 * Chiếm cờ fulfillment_due nguyên tử và giao ngay một đơn đã thanh toán; nhiều lượt gọi cùng lúc chỉ có một lượt thực thi.
 */
export async function claimAndFulfillPaidOrder(
  env: Env,
  orderId: string,
  nowMs?: number,
): Promise<OrderStatus | null> {
  const claimed = await env.DB.prepare(
    `UPDATE orders
     SET fulfillment_due = 0
     WHERE id = ?1 AND payment_status = 'paid' AND fulfillment_due = 1
     RETURNING id, order_code`,
  )
    .bind(orderId)
    .first<{ id: string; order_code: string }>();
  if (!claimed) {
    return null;
  }
  return executePaidOrderFulfillment(env, claimed, nowMs);
}

/**
 * Đảm bảo đơn đã được giao nếu còn cờ fulfillment_due, đồng thời báo trạng thái sẵn sàng để trang chờ chuyển đúng lúc.
 */
export async function ensurePaidOrderFulfilledAndCheckReadiness(
  env: Env,
  orderId: string,
  nowMs: number = Date.now(),
): Promise<OrderFulfillmentReadiness> {
  let order = await env.DB.prepare(
    'SELECT id, status, payment_status, fulfillment_due, paid_at FROM orders WHERE id = ?1',
  )
    .bind(orderId)
    .first<{
      id: string;
      status: OrderStatus;
      payment_status: string;
      fulfillment_due: number;
      paid_at: number | null;
    }>();

  if (!order) {
    return { orderStatus: null, fulfillmentReady: true };
  }

  if (order.payment_status === 'paid' && order.fulfillment_due === 1) {
    await claimAndFulfillPaidOrder(env, order.id, nowMs);
    order = await env.DB.prepare(
      'SELECT id, status, payment_status, fulfillment_due, paid_at FROM orders WHERE id = ?1',
    )
      .bind(orderId)
      .first<{
        id: string;
        status: OrderStatus;
        payment_status: string;
        fulfillment_due: number;
        paid_at: number | null;
      }>();
    if (!order) {
      return { orderStatus: null, fulfillmentReady: true };
    }
  }

  if (order.status !== 'preparing') {
    return { orderStatus: order.status, fulfillmentReady: true };
  }

  const state = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM order_items WHERE order_id = ?1 AND fulfillment_mode != 'manual') AS auto_items,
       (SELECT COUNT(*) FROM tickets WHERE order_id = ?1 AND category = 'fulfillment_issue') AS issue_tickets,
       (SELECT COUNT(*) FROM supplier_purchases WHERE order_id = ?1 AND status = 'pending_call') AS pending_calls,
       (SELECT COUNT(*) FROM supplier_purchases WHERE order_id = ?1 AND status IN ('processing', 'uncertain', 'escalated_ticket')) AS settled_purchases`,
  )
    .bind(order.id)
    .first<{
      auto_items: number;
      issue_tickets: number;
      pending_calls: number;
      settled_purchases: number;
    }>();

  const autoItems = Number(state?.auto_items ?? 0);
  const issueTickets = Number(state?.issue_tickets ?? 0);
  const pendingCalls = Number(state?.pending_calls ?? 0);
  const settledPurchases = Number(state?.settled_purchases ?? 0);
  const withinGraceWindow =
    order.paid_at !== null && nowMs - order.paid_at < FULFILLMENT_GRACE_WINDOW_MS;
  const stillInFlight =
    autoItems > 0 &&
    issueTickets === 0 &&
    withinGraceWindow &&
    (pendingCalls > 0 || settledPurchases === 0);

  return { orderStatus: order.status, fulfillmentReady: !stillInFlight };
}

/**
 * Giao dự phòng các đơn còn cờ fulfillment_due = 1 trong cron mỗi phút.
 */
export async function fulfillPaidOrders(env: Env): Promise<void> {
  // Hạ cờ ngay lúc lấy ra, nên hai lượt cron chồng nhau không giao cùng một đơn hai lần.
  const due = await env.DB.prepare(
    `UPDATE orders SET fulfillment_due = 0
     WHERE id IN (SELECT id FROM orders WHERE fulfillment_due = 1 ORDER BY paid_at LIMIT 10)
     RETURNING id, order_code`,
  ).all<{ id: string; order_code: string }>();
  for (const order of due.results) {
    await executePaidOrderFulfillment(env, order);
  }
}

/**
 * Tạo đơn hàng mới an toàn, idempotent theo (user_id, idempotency_key) và chụp lại giá + điều khoản bảo hành.
 */
export async function createOrder(
  env: Env,
  params: {
    userId: string;
    items: Array<{ productId: string; variantId?: string; quantity: number; customerInputValue?: string }>;
    paymentMethod: PaymentMethod;
    idempotencyKey: string;
    customerNote?: string;
    nowMs?: number;
  },
): Promise<CreateOrderResult> {
  const db = env.DB;
  const nowMs = params.nowMs ?? Date.now();

  // Bước 1: Kiểm tra chống bấm mua trùng cùng idempotencyKey.
  const existing = await db
    .prepare('SELECT * FROM orders WHERE user_id = ?1 AND idempotency_key = ?2')
    .bind(params.userId, params.idempotencyKey)
    .first<OrderRow>();
  if (existing) {
    const intent = await db
      .prepare('SELECT * FROM payment_intents WHERE order_id = ?1 ORDER BY created_at DESC LIMIT 1')
      .bind(existing.id)
      .first<PaymentIntentRow>();
    return { ok: true, order: existing, paymentIntent: intent ?? null, replayed: true };
  }

  if (params.items.length === 0) {
    return { ok: false, error: 'Order must contain at least one item', statusCode: 400 };
  }

  // Bước 2: Đọc và xác thực từng sản phẩm đang hoạt động cùng trường nhập liệu khách (nếu bắt buộc).
  const snapshots: Array<{
    productId: string;
    variantId: string | null;
    variantName: string;
    productName: string;
    fulfillmentMode: FulfillmentMode;
    quantity: number;
    unitPriceVnd: number;
    unitCostVnd: number;
    warrantyType: WarrantyType;
    warrantyDuration: number;
    warrantyTerms: string;
    customerInputValue: string | null;
  }> = [];

  let totalVnd = 0;
  for (const item of params.items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0 || item.quantity > 50) {
      return { ok: false, error: 'Invalid item quantity (1-50)', statusCode: 400 };
    }
    const product = await db
      .prepare('SELECT * FROM products WHERE id = ?1')
      .bind(item.productId)
      .first<{
        id: string;
        name: string;
        fulfillment_mode: FulfillmentMode;
        cost_vnd: number;
        price_vnd: number;
        sale_status: string;
        warranty_type: WarrantyType;
        warranty_duration: number;
        warranty_terms: string;
        customer_input_required: number;
        customer_input_label: string;
      }>();

    if (!product) {
      return { ok: false, error: `Product not found: ${item.productId}`, statusCode: 404 };
    }
    if (product.sale_status !== 'active') {
      return { ok: false, error: `Product is temporarily unavailable: ${product.name}`, statusCode: 409 };
    }
    const cleanInput = item.customerInputValue?.trim() ?? '';
    if (product.customer_input_required === 1 && !cleanInput) {
      return {
        ok: false,
        error: `Missing required customer input: ${product.customer_input_label || product.name}`,
        statusCode: 400,
      };
    }

    const variantsRes = await db
      .prepare(
        `SELECT id, name, price_vnd, cost_vnd, warranty_type, warranty_duration, warranty_terms, is_default
         FROM product_variants
         WHERE product_id = ?1 AND is_active = 1
         ORDER BY is_default DESC, sort_order ASC, price_vnd ASC`,
      )
      .bind(product.id)
      .all<{
        id: string;
        name: string;
        price_vnd: number;
        cost_vnd: number | null;
        warranty_type: WarrantyType;
        warranty_duration: number;
        warranty_terms: string;
        is_default: number;
      }>();

    let selectedVariant: (typeof variantsRes.results)[number] | null = null;
    if (item.variantId) {
      selectedVariant = variantsRes.results.find((v) => v.id === item.variantId) ?? null;
      if (!selectedVariant) {
        return {
          ok: false,
          error: 'Invalid or unavailable product variant',
          statusCode: 400,
        };
      }
    } else if (variantsRes.results.length > 0) {
      selectedVariant = variantsRes.results.find((v) => v.is_default === 1) ?? variantsRes.results[0];
    }

    const unitPriceVnd = selectedVariant ? selectedVariant.price_vnd : product.price_vnd;
    const unitCostVnd = selectedVariant?.cost_vnd ?? product.cost_vnd;
    const warrantyType = selectedVariant ? selectedVariant.warranty_type : product.warranty_type;
    const warrantyDuration = selectedVariant ? selectedVariant.warranty_duration : product.warranty_duration;
    const warrantyTerms = (selectedVariant?.warranty_terms || '').trim() || product.warranty_terms;
    const productName = selectedVariant ? `${product.name} (${selectedVariant.name})` : product.name;

    snapshots.push({
      productId: product.id,
      variantId: selectedVariant?.id ?? null,
      variantName: selectedVariant?.name ?? '',
      productName,
      fulfillmentMode: product.fulfillment_mode,
      quantity: item.quantity,
      unitPriceVnd,
      unitCostVnd,
      warrantyType,
      warrantyDuration,
      warrantyTerms,
      customerInputValue: cleanInput || null,
    });
    totalVnd += unitPriceVnd * item.quantity;
  }

  const orderId = createId('ord');
  const orderCode = createDisplayCode('TD');

  // Bước 3: Trả bằng ví thì trừ tiền trước khi giao hàng; chuyển khoản thì giữ số tiền trước khi lưu đơn.
  let reserved: ReservedPayment | null = null;
  if (params.paymentMethod === 'wallet') {
    const debit = await debitWalletAtomic(db, {
      userId: params.userId,
      amountVnd: totalVnd,
      entryType: 'order_debit',
      referenceType: 'order',
      referenceId: params.idempotencyKey,
      idempotencyKey: `order_pay_${params.userId}_${params.idempotencyKey}`,
      note: `Wallet payment for order ${orderCode}`,
      nowMs,
    });
    if (!debit.ok) {
      return { ok: false, error: 'Insufficient wallet balance', statusCode: 402 };
    }
    if (debit.replayed) {
      const replayOrder = await db
        .prepare('SELECT * FROM orders WHERE user_id = ?1 AND idempotency_key = ?2')
        .bind(params.userId, params.idempotencyKey)
        .first<OrderRow>();
      if (replayOrder) {
        return { ok: true, order: replayOrder, paymentIntent: null, replayed: true };
      }
    }
  } else {
    try {
      reserved = await reservePayment(env, { id: orderCode, userId: params.userId, originalVnd: totalVnd });
    } catch (error) {
      if (error instanceof PaymentRefusedError) {
        return { ok: false, error: error.message, statusCode: error.statusCode };
      }
      throw error;
    }
  }

  // Bước 4: Lưu bản ghi đơn hàng và order_items đã chụp giá/bảo hành.
  try {
    await db
      .prepare(
        `INSERT INTO orders (
          id, order_code, user_id, status, payment_method, payment_status,
          total_vnd, cost_total_vnd, idempotency_key, customer_note, paid_at, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, ?11, ?11)`,
      )
      .bind(
        orderId,
        orderCode,
        params.userId,
        params.paymentMethod === 'wallet' ? 'preparing' : 'pending_payment',
        params.paymentMethod,
        params.paymentMethod === 'wallet' ? 'paid' : 'unpaid',
        totalVnd,
        params.idempotencyKey,
        params.customerNote?.trim() ?? '',
        params.paymentMethod === 'wallet' ? nowMs : null,
        nowMs,
      )
      .run();
  } catch {
    if (reserved) {
      await releasePayment(env, reserved);
    }
    const replayOrder = await db
      .prepare('SELECT * FROM orders WHERE user_id = ?1 AND idempotency_key = ?2')
      .bind(params.userId, params.idempotencyKey)
      .first<OrderRow>();
    if (replayOrder) {
      return { ok: true, order: replayOrder, paymentIntent: null, replayed: true };
    }
    throw new Error(`Failed to insert order for userId=${params.userId}`);
  }

  for (const snap of snapshots) {
    await db
      .prepare(
        `INSERT INTO order_items (
          id, order_id, product_id, variant_id, variant_name, product_name, fulfillment_mode, quantity, delivered_quantity,
          unit_price_vnd, unit_cost_vnd, warranty_type, warranty_duration, warranty_terms,
          customer_input_value, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)`,
      )
      .bind(
        createId('oi'),
        orderId,
        snap.productId,
        snap.variantId,
        snap.variantName,
        snap.productName,
        snap.fulfillmentMode,
        snap.quantity,
        snap.unitPriceVnd,
        snap.unitCostVnd,
        snap.warrantyType,
        snap.warrantyDuration,
        snap.warrantyTerms,
        snap.customerInputValue,
        nowMs,
      )
      .run();
  }

  // Bước 5: Kích hoạt giao hàng ngay với thanh toán ví, hoặc tạo mã VietQR Nam A Bank.
  let paymentIntent: PaymentIntentRow | null = null;
  if (reserved) {
    paymentIntent = await savePaymentIntent(db, reserved, { kind: 'order', orderId, nowMs });
  } else {
    await fulfillOrder(env, orderId, nowMs);
  }

  const finalOrder = await db
    .prepare('SELECT * FROM orders WHERE id = ?1')
    .bind(orderId)
    .first<OrderRow>();

  return { ok: true, order: finalOrder!, paymentIntent, replayed: false };
}

/**
 * Chuyển đổi đơn hàng sang DTO trả về cho khách: giải mã hàng đã giao nhưng TUYỆT ĐỐI KHÔNG lộ giá vốn hay tên NCC.
 */
export async function toCustomerOrderDetail(
  env: Env,
  order: OrderRow,
  nowMs: number = Date.now(),
) {
  const itemsRes = await env.DB.prepare('SELECT * FROM order_items WHERE order_id = ?1')
    .bind(order.id)
    .all<OrderItemRow>();

  const deliveredRes = await env.DB.prepare(
    'SELECT * FROM delivered_items WHERE order_id = ?1 ORDER BY delivered_at ASC',
  )
    .bind(order.id)
    .all<DeliveredItemRow>();

  const deliveredByItem = new Map<string, Array<Record<string, unknown>>>();
  for (const unit of deliveredRes.results) {
    let payload: string | null = null;
    try {
      payload = await decryptSecret(unit.payload_encrypted, env.DELIVERY_KEY);
    } catch {
      payload = null;
    }

    const list = deliveredByItem.get(unit.order_item_id) ?? [];
    list.push({
      id: unit.id,
      payload,
      status: unit.status,
      replacedByItemId: unit.replaced_by_item_id,
      warrantyType: unit.warranty_type,
      warrantyExpiresAt: unit.warranty_expires_at,
      remainingWarrantyDays: computeRemainingWarrantyDays(unit.warranty_type, unit.warranty_expires_at, nowMs),
      deliveredAt: unit.delivered_at,
    });
    deliveredByItem.set(unit.order_item_id, list);
  }

  const paymentIntent = await env.DB.prepare(
    'SELECT id, status, original_vnd, discount_vnd, payable_vnd, bank_code, account_number, account_name, qr_url, expires_at FROM payment_intents WHERE order_id = ?1 ORDER BY created_at DESC LIMIT 1',
  )
    .bind(order.id)
    .first<Record<string, unknown>>();

  return {
    id: order.id,
    orderCode: order.order_code,
    status: order.status,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    totalVnd: order.total_vnd,
    customerNote: order.customer_note,
    paidAt: order.paid_at,
    deliveredAt: order.delivered_at,
    createdAt: order.created_at,
    paymentIntent: paymentIntent
      ? {
          id: paymentIntent.id,
          status:
            paymentIntent.status === 'pending' && Number(paymentIntent.expires_at) <= nowMs
              ? 'expired'
              : paymentIntent.status,
          originalVnd: paymentIntent.original_vnd,
          discountVnd: paymentIntent.discount_vnd,
          payableVnd: paymentIntent.payable_vnd,
          bankCode: paymentIntent.bank_code,
          accountNumber: paymentIntent.account_number,
          accountName: paymentIntent.account_name,
          qrUrl: buildVietQrUrl({
            bankCode: String(paymentIntent.bank_code),
            accountNumber: String(paymentIntent.account_number),
            payableVnd: Number(paymentIntent.payable_vnd),
          }),
          expiresAt: paymentIntent.expires_at,
        }
      : null,
    items: itemsRes.results.map((item) => ({
      id: item.id,
      productId: item.product_id,
      variantId: item.variant_id ?? null,
      variantName: item.variant_name ?? '',
      productName: item.product_name,
      quantity: item.quantity,
      deliveredQuantity: item.delivered_quantity,
      unitPriceVnd: item.unit_price_vnd,
      warrantyType: item.warranty_type,
      warrantyDuration: item.warranty_duration,
      warrantyTerms: item.warranty_terms,
      customerInputValue: item.customer_input_value,
      deliveredUnits: deliveredByItem.get(item.id) ?? [],
    })),
  };
}
