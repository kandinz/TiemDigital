import type { Env, SupplierCapabilityGroup, SupplierPurchaseStatus, WarrantyType } from '../types.ts';
import { createDisplayCode, createId } from '../lib/ids.ts';
import { decryptSecret, encryptSecret } from '../lib/crypto.ts';
import { evaluatePriceUpdate } from '../lib/pricing.ts';
import { getSetting } from '../lib/settings.ts';
import { calculateWarrantyExpiresAt } from '../lib/warranty.ts';
import { getSupplierAdapter } from '../suppliers/registry.ts';
import { recordAuditLog } from './audit.ts';
import { sendAdminTelegramAlert } from './notifications.ts';

const POLL_BACKOFF_MINUTES = [1, 2, 5, 10, 30];
const MAX_POLL_DURATION_MS = 24 * 60 * 60 * 1000;

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  adapter_key: string;
  capability_group: SupplierCapabilityGroup;
  base_url: string;
  api_key_encrypted: string | null;
  balance_vnd: number;
  low_balance_threshold_vnd: number;
  retry_on_timeout: number;
  is_active: number;
  last_synced_at: number | null;
}

export interface ProductOfferRow {
  id: string;
  product_id: string;
  supplier_id: string;
  external_product_id: string;
  priority: number;
  cost_vnd: number;
  stock_count: number | null;
  is_active: number;
}

export interface PurchaseOrderItemContext {
  id: string;
  order_id: string;
  product_id: string;
  product_name: string;
  unit_price_vnd: number;
  warranty_type: WarrantyType;
  warranty_duration: number;
  customer_input_value: string | null;
}

export interface SupplierPurchaseOutcome {
  deliveredCount: number;
  remainingCount: number;
  totalCostVnd: number;
  pendingCount: number;
  escalatedTicketId: string | null;
}

function getNextPollDelayMs(retryCount: number): number {
  const index = Math.min(Math.max(retryCount, 0), POLL_BACKOFF_MINUTES.length - 1);
  return POLL_BACKOFF_MINUTES[index] * 60 * 1000;
}

async function createFulfillmentTicket(
  db: D1Database,
  params: {
    userId: string;
    orderId: string;
    orderItemId: string;
    supplierId?: string | null;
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
        order_id, order_item_id, supplier_id, created_at, updated_at
      ) VALUES (?1, ?2, ?3, 'fulfillment_issue', 'open', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`,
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
      params.supplierId ?? null,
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

async function saveDeliveredUnits(
  env: Env,
  params: {
    orderItem: PurchaseOrderItemContext;
    supplierId: string;
    purchaseId: string;
    payloads: string[];
    unitCostVnd: number;
    nowMs: number;
  },
): Promise<void> {
  const expiresAt = calculateWarrantyExpiresAt(
    params.orderItem.warranty_type,
    params.orderItem.warranty_duration,
    params.nowMs,
  );
  for (const rawPayload of params.payloads) {
    const encrypted = await encryptSecret(rawPayload, env.DELIVERY_KEY);
    await env.DB.prepare(
      `INSERT INTO delivered_items (
        id, order_id, order_item_id, payload_encrypted, source_type,
        supplier_id, supplier_purchase_id, cost_vnd, status,
        warranty_type, warranty_expires_at, delivered_at, created_at
      ) VALUES (?1, ?2, ?3, ?4, 'supplier', ?5, ?6, ?7, 'active', ?8, ?9, ?10, ?10)`,
    )
      .bind(
        createId('dlv'),
        params.orderItem.order_id,
        params.orderItem.id,
        encrypted,
        params.supplierId,
        params.purchaseId,
        params.unitCostVnd,
        params.orderItem.warranty_type,
        expiresAt,
        params.nowMs,
      )
      .run();
  }
}

/**
 * Điều phối tự mua từ nhiều NCC theo thứ tự ưu tiên.
 * Quy tắc an toàn:
 * - Luôn lưu purchase_key vào D1 TRƯỚC KHI gọi HTTP tới NCC.
 * - Bỏ qua nguồn giá vốn cao hơn giá khách đã trả hoặc hết hàng/thiếu số dư.
 * - Khi gặp lỗi không rõ kết quả (uncertain): KHÔNG tự nhảy sang NCC khác mua trùng; lập tức tra cứu lại hoặc chuyển ticket cho admin.
 * - Khi tất cả nguồn đều lỗi/hết hàng: KHÔNG tự động hoàn tiền vào ví; tự động tạo fulfillment_issue ticket.
 */
export async function purchaseFromOffers(
  env: Env,
  params: {
    userId: string;
    orderItem: PurchaseOrderItemContext;
    quantityNeeded: number;
    nowMs?: number;
  },
): Promise<SupplierPurchaseOutcome> {
  const db = env.DB;
  const nowMs = params.nowMs ?? Date.now();
  let remaining = params.quantityNeeded;
  let deliveredCount = 0;
  let totalCostVnd = 0;
  let pendingCount = 0;
  let escalatedTicketId: string | null = null;
  const diagnostics: string[] = [];

  const offersRes = await db
    .prepare(
      `SELECT o.*, s.code AS supplier_code, s.adapter_key, s.capability_group,
              s.base_url, s.api_key_encrypted, s.balance_vnd,
              s.low_balance_threshold_vnd, s.retry_on_timeout, s.is_active AS supplier_active
       FROM product_offers o
       JOIN suppliers s ON s.id = o.supplier_id
       WHERE o.product_id = ?1 AND o.is_active = 1 AND s.is_active = 1
       ORDER BY o.priority ASC, o.cost_vnd ASC`,
    )
    .bind(params.orderItem.product_id)
    .all<
      ProductOfferRow & {
        supplier_code: string;
        adapter_key: string;
        capability_group: SupplierCapabilityGroup;
        base_url: string;
        api_key_encrypted: string | null;
        balance_vnd: number;
        low_balance_threshold_vnd: number;
        retry_on_timeout: number;
      }
    >();

  const usdVndRate = await getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500);

  // Bước 1: Duyệt từng nguồn NCC theo priority từ cao xuống thấp.
  for (let idx = 0; idx < offersRes.results.length && remaining > 0; idx += 1) {
    const offer = offersRes.results[idx];
    const adapter = getSupplierAdapter(offer.adapter_key);
    if (!adapter) {
      diagnostics.push(`${offer.supplier_code}: adapter not registered (${offer.adapter_key})`);
      continue;
    }

    const apiKey = offer.api_key_encrypted
      ? await decryptSecret(offer.api_key_encrypted, env.DELIVERY_KEY)
      : '';
    const ctx = { baseUrl: offer.base_url, apiKey, usdVndRate };

    // Bước 2: Kiểm tra giá vốn, tồn kho và số dư ví NCC ngay trước khi đặt mua.
    const quote = await adapter.quoteProduct(ctx, offer.external_product_id);
    if (!quote.available) {
      diagnostics.push(`${offer.supplier_code}: unavailable (${quote.error ?? 'out of stock'})`);
      continue;
    }
    if (quote.costVnd > params.orderItem.unit_price_vnd) {
      diagnostics.push(`${offer.supplier_code}: cost ${quote.costVnd} exceeds paid unit price ${params.orderItem.unit_price_vnd}`);
      continue;
    }

    const balance = await adapter.getBalance(ctx);
    const maxAffordableQty =
      quote.costVnd > 0 ? Math.floor(balance.balanceVnd / quote.costVnd) : remaining;
    if (balance.ok && balance.balanceVnd < offer.low_balance_threshold_vnd) {
      await sendAdminTelegramAlert(
        env,
        `[SUPPLIER] Low balance alert for ${offer.supplier_code}: ${balance.balanceVnd} VND (threshold ${offer.low_balance_threshold_vnd})`,
      );
    }
    if (!balance.ok || maxAffordableQty <= 0) {
      diagnostics.push(`${offer.supplier_code}: insufficient supplier balance (${balance.balanceVnd})`);
      continue;
    }

    const stockCap = quote.stockCount !== null && quote.stockCount >= 0 ? quote.stockCount : remaining;
    const buyQty = Math.min(remaining, maxAffordableQty, stockCap);
    if (buyQty <= 0) {
      diagnostics.push(`${offer.supplier_code}: zero purchasable quantity`);
      continue;
    }

    // Bước 3: Lưu purchase_key tất định vào D1 TRƯỚC KHI gửi request mua hàng.
    const purchaseId = createId('pur');
    const purchaseKey = `td_${params.orderItem.id}_${offer.id}_${deliveredCount}_${buyQty}`;
    await db
      .prepare(
        `INSERT INTO supplier_purchases (
          id, order_id, order_item_id, offer_id, supplier_id, purchase_key,
          external_product_id, quantity_requested, quantity_delivered, unit_cost_vnd,
          total_cost_vnd, status, retry_count, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, 0, 'pending_call', 0, ?10, ?10)`,
      )
      .bind(
        purchaseId,
        params.orderItem.order_id,
        params.orderItem.id,
        offer.id,
        offer.supplier_id,
        purchaseKey,
        offer.external_product_id,
        buyQty,
        quote.costVnd,
        nowMs,
      )
      .run();

    // Bước 4: Gọi adapter mua hàng và bọc mọi ngoại lệ mạng thành kết quả uncertain.
    let result;
    try {
      result = await adapter.createOrder(ctx, {
        purchaseKey,
        externalProductId: offer.external_product_id,
        quantity: buyQty,
        customerInput: params.orderItem.customer_input_value,
        maxUnitCostVnd: params.orderItem.unit_price_vnd,
      });
    } catch (error) {
      result = {
        outcome: 'uncertain' as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    if (result.outcome === 'succeeded' || result.outcome === 'partial') {
      const payloads = result.deliveredPayloads ?? [];
      const unitCost = result.unitCostVnd ?? quote.costVnd;
      const actualCost = result.totalCostVnd ?? unitCost * payloads.length;
      const status: SupplierPurchaseStatus =
        payloads.length >= buyQty ? 'succeeded' : 'partial';

      if (payloads.length > 0) {
        await saveDeliveredUnits(env, {
          orderItem: params.orderItem,
          supplierId: offer.supplier_id,
          purchaseId,
          payloads,
          unitCostVnd: unitCost,
          nowMs,
        });
      }

      await db
        .prepare(
          `UPDATE supplier_purchases
           SET status = ?1, supplier_order_id = ?2, quantity_delivered = ?3,
               unit_cost_vnd = ?4, total_cost_vnd = ?5, raw_summary = ?6,
               last_error = ?7, updated_at = ?8
           WHERE id = ?9`,
        )
        .bind(
          status,
          result.supplierOrderId ?? null,
          payloads.length,
          unitCost,
          actualCost,
          result.rawSummary ?? null,
          result.error ?? null,
          nowMs,
          purchaseId,
        )
        .run();

      deliveredCount += payloads.length;
      remaining -= payloads.length;
      totalCostVnd += actualCost;
      continue;
    }

    if (result.outcome === 'processing') {
      const nextPollAt = nowMs + getNextPollDelayMs(0);
      await db
        .prepare(
          `UPDATE supplier_purchases
           SET status = 'processing', supplier_order_id = ?1, next_poll_at = ?2,
               raw_summary = ?3, updated_at = ?4
           WHERE id = ?5`,
        )
        .bind(result.supplierOrderId ?? null, nextPollAt, result.rawSummary ?? null, nowMs, purchaseId)
        .run();
      pendingCount += buyQty;
      remaining -= buyQty;
      continue;
    }

    if (result.outcome === 'failed') {
      await db
        .prepare(
          `UPDATE supplier_purchases
           SET status = 'failed', last_error = ?1, raw_summary = ?2, updated_at = ?3
           WHERE id = ?4`,
        )
        .bind(result.error ?? 'Supplier rejected order', result.rawSummary ?? null, nowMs, purchaseId)
        .run();
      diagnostics.push(`${offer.supplier_code}: failed (${result.error ?? 'rejected'})`);
      continue;
    }

    // Bước 5: Kết quả uncertain -> không mua lại, không chuyển nguồn mù; dò lại nếu NCC có API lịch sử, nếu không thì chuyển thẳng admin.
    const canLookup =
      adapter.hasHistoryApi !== false &&
      (offer.capability_group === 'key_and_lookup' ||
        offer.capability_group === 'key_no_lookup' ||
        Boolean(adapter.listRecentOrders));

    if (canLookup) {
      await db
        .prepare(
          `UPDATE supplier_purchases
           SET status = 'uncertain', next_poll_at = ?1, last_error = ?2, updated_at = ?3
           WHERE id = ?4`,
        )
        .bind(nowMs + getNextPollDelayMs(0), result.error ?? 'Uncertain network error', nowMs, purchaseId)
        .run();
      pendingCount += buyQty;
      remaining -= buyQty;
      escalatedTicketId = await createFulfillmentTicket(db, {
        userId: params.userId,
        orderId: params.orderItem.order_id,
        orderItemId: params.orderItem.id,
        supplierId: offer.supplier_id,
        priority: 'urgent',
        subject: `Kiểm tra giao dịch NCC không rõ kết quả (${offer.supplier_code})`,
        description: `Lần mua purchase_key=${purchaseKey} gặp lỗi kết nối hoặc không rõ kết quả: ${result.error ?? 'timeout'}. Hệ thống đã khóa KHÔNG mua trùng và sẽ tự dò lại trạng thái.`,
        nowMs,
      });
      await sendAdminTelegramAlert(
        env,
        `[SUPPLIER] Uncertain purchase ${purchaseKey} on ${offer.supplier_code}; blocked retry, ticket ${escalatedTicketId}`,
      );
      break;
    }

    await db
      .prepare(
        `UPDATE supplier_purchases
         SET status = 'escalated_ticket', last_error = ?1, updated_at = ?2
         WHERE id = ?3`,
      )
      .bind(result.error ?? 'Uncertain error without lookup API', nowMs, purchaseId)
      .run();
    escalatedTicketId = await createFulfillmentTicket(db, {
      userId: params.userId,
      orderId: params.orderItem.order_id,
      orderItemId: params.orderItem.id,
      supplierId: offer.supplier_id,
      priority: 'urgent',
      subject: `Sự cố NCC không có API tra cứu (${offer.supplier_code})`,
      description: `Lần mua purchase_key=${purchaseKey} bị gián đoạn kết nối và NCC không hỗ trợ tra cứu lại. Admin cần kiểm tra trực tiếp trên trang NCC.`,
      nowMs,
    });
    pendingCount += buyQty;
    remaining -= buyQty;
    break;
  }

  // Bước 6: Nếu vẫn còn thiếu số lượng chưa được mua/chờ giao -> tạo ticket (KHÔNG tự hoàn tiền).
  if (remaining > 0 && !escalatedTicketId) {
    escalatedTicketId = await createFulfillmentTicket(db, {
      userId: params.userId,
      orderId: params.orderItem.order_id,
      orderItemId: params.orderItem.id,
      priority: 'high',
      subject: `Hết nguồn giao ${remaining} sản phẩm ${params.orderItem.product_name}`,
      description: `Tất cả nguồn NCC đều không thể giao đủ ${params.quantityNeeded} sản phẩm (còn thiếu ${remaining}). Theo chính sách, hệ thống không tự hoàn ví. Chi tiết: ${diagnostics.join('; ') || 'chưa gắn NCC khả dụng'}.`,
      nowMs,
    });
    await sendAdminTelegramAlert(
      env,
      `[FULFILLMENT] All suppliers exhausted for order ${params.orderItem.order_id}, item ${params.orderItem.id} (missing ${remaining}) -> ticket ${escalatedTicketId}`,
    );
  }

  return {
    deliveredCount,
    remainingCount: remaining,
    totalCostVnd,
    pendingCount,
    escalatedTicketId,
  };
}

/**
 * Tự động hỏi lại các giao dịch NCC đang processing hoặc uncertain theo lịch backoff (1, 2, 5, 10, 30 phút).
 */
export async function pollPendingSupplierPurchases(
  env: Env,
  nowMs: number = Date.now(),
): Promise<{ polled: number; completed: number; escalated: number }> {
  const db = env.DB;
  const rows = await db
    .prepare(
      `SELECT p.*, s.adapter_key, s.base_url, s.api_key_encrypted, s.code AS supplier_code,
              oi.product_id, oi.product_name, oi.unit_price_vnd, oi.warranty_type,
              oi.warranty_duration, oi.customer_input_value, o.user_id
       FROM supplier_purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       JOIN order_items oi ON oi.id = p.order_item_id
       JOIN orders o ON o.id = p.order_id
       WHERE p.status IN ('processing', 'uncertain')
         AND (p.next_poll_at IS NULL OR p.next_poll_at <= ?1)
       ORDER BY p.next_poll_at ASC
       LIMIT 30`,
    )
    .bind(nowMs)
    .all<{
      id: string;
      order_id: string;
      order_item_id: string;
      supplier_id: string;
      purchase_key: string;
      supplier_order_id: string | null;
      quantity_requested: number;
      unit_cost_vnd: number;
      retry_count: number;
      created_at: number;
      adapter_key: string;
      base_url: string;
      api_key_encrypted: string | null;
      supplier_code: string;
      product_id: string;
      product_name: string;
      unit_price_vnd: number;
      warranty_type: WarrantyType;
      warranty_duration: number;
      customer_input_value: string | null;
      user_id: string;
    }>();

  let completed = 0;
  let escalated = 0;

  for (const row of rows.results) {
    if (nowMs - row.created_at > MAX_POLL_DURATION_MS) {
      await db
        .prepare(
          `UPDATE supplier_purchases SET status = 'escalated_ticket', next_poll_at = NULL, updated_at = ?1 WHERE id = ?2`,
        )
        .bind(nowMs, row.id)
        .run();
      await createFulfillmentTicket(db, {
        userId: row.user_id,
        orderId: row.order_id,
        orderItemId: row.order_item_id,
        supplierId: row.supplier_id,
        priority: 'urgent',
        subject: `Đơn NCC quá 24 giờ chưa hoàn tất (${row.supplier_code})`,
        description: `Giao dịch purchase_key=${row.purchase_key} đã quá 24 giờ chưa nhận đủ hàng từ ${row.supplier_code}. Admin vui lòng kiểm tra trực tiếp.`,
        nowMs,
      });
      escalated += 1;
      continue;
    }

    const adapter = getSupplierAdapter(row.adapter_key);
    if (!adapter) {
      continue;
    }
    const apiKey = row.api_key_encrypted
      ? await decryptSecret(row.api_key_encrypted, env.DELIVERY_KEY)
      : '';
    const usdVndRate = await getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500);
    const ctx = { baseUrl: row.base_url, apiKey, usdVndRate };

    let lookup = null;
    if (row.supplier_order_id && adapter.getOrderStatus) {
      lookup = await adapter.getOrderStatus(ctx, row.supplier_order_id, row.purchase_key);
    } else if (adapter.listRecentOrders) {
      const matches = await adapter.listRecentOrders(ctx, row.purchase_key);
      lookup = matches[0] ?? null;
    }

    if (lookup && (lookup.outcome === 'succeeded' || lookup.outcome === 'partial')) {
      const payloads = lookup.deliveredPayloads ?? [];
      const unitCost = lookup.unitCostVnd ?? row.unit_cost_vnd;
      const totalCost = lookup.totalCostVnd ?? unitCost * payloads.length;
      if (payloads.length > 0) {
        await saveDeliveredUnits(env, {
          orderItem: {
            id: row.order_item_id,
            order_id: row.order_id,
            product_id: row.product_id,
            product_name: row.product_name,
            unit_price_vnd: row.unit_price_vnd,
            warranty_type: row.warranty_type,
            warranty_duration: row.warranty_duration,
            customer_input_value: row.customer_input_value,
          },
          supplierId: row.supplier_id,
          purchaseId: row.id,
          payloads,
          unitCostVnd: unitCost,
          nowMs,
        });
      }
      await db
        .prepare(
          `UPDATE supplier_purchases
           SET status = ?1, quantity_delivered = ?2, unit_cost_vnd = ?3,
               total_cost_vnd = ?4, next_poll_at = NULL, updated_at = ?5
           WHERE id = ?6`,
        )
        .bind(
          payloads.length >= row.quantity_requested ? 'succeeded' : 'partial',
          payloads.length,
          unitCost,
          totalCost,
          nowMs,
          row.id,
        )
        .run();
      await db
        .prepare(
          `UPDATE order_items
           SET delivered_quantity = (
             SELECT COUNT(*) FROM delivered_items WHERE order_item_id = ?1 AND status = 'active'
           ), updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(row.order_item_id, nowMs)
        .run();
      await db
        .prepare(
          `UPDATE orders
           SET status = CASE
             WHEN (SELECT SUM(delivered_quantity) FROM order_items WHERE order_id = ?1) >= (SELECT SUM(quantity) FROM order_items WHERE order_id = ?1)
               THEN 'delivered'
             WHEN (SELECT SUM(delivered_quantity) FROM order_items WHERE order_id = ?1) > 0
               THEN 'partial'
             ELSE status
           END,
           cost_total_vnd = (
             SELECT COALESCE(SUM(cost_vnd), 0) FROM delivered_items WHERE order_id = ?1 AND status != 'revoked'
           ),
           delivered_at = CASE
             WHEN (SELECT SUM(delivered_quantity) FROM order_items WHERE order_id = ?1) >= (SELECT SUM(quantity) FROM order_items WHERE order_id = ?1)
               THEN COALESCE(delivered_at, ?2)
             ELSE delivered_at
           END,
           updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(row.order_id, nowMs)
        .run();
      completed += 1;
      continue;
    }

    const nextRetry = row.retry_count + 1;
    await db
      .prepare(
        `UPDATE supplier_purchases
         SET retry_count = ?1, next_poll_at = ?2, updated_at = ?3
         WHERE id = ?4`,
      )
      .bind(nextRetry, nowMs + getNextPollDelayMs(nextRetry), nowMs, row.id)
      .run();
  }

  return { polled: rows.results.length, completed, escalated };
}

/**
 * Đồng bộ giá vốn và tồn kho cho các sản phẩm đang đăng bán; tự động tạm ngừng khi biến động bất thường >30% hoặc nguy cơ bán lỗ.
 */
export async function syncActiveSupplierPrices(
  env: Env,
  nowMs: number = Date.now(),
): Promise<{ checkedProducts: number; updatedProducts: number; pausedProducts: number }> {
  const db = env.DB;
  const defaultMargin = await getSetting<number>(db, 'pricing.default_margin_pct', 15);
  const usdVndRate = await getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500);

  const productsRes = await db
    .prepare(
      `SELECT p.id, p.name, p.fulfillment_mode, p.pricing_mode, p.margin_pct, p.cost_vnd, p.price_vnd, p.sale_status,
              c.default_margin_pct AS category_margin_pct
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.sale_status = 'active'
         AND p.fulfillment_mode IN ('supplier', 'stock_then_supplier')`,
    )
    .all<{
      id: string;
      name: string;
      fulfillment_mode: string;
      pricing_mode: 'auto_margin' | 'fixed';
      margin_pct: number | null;
      cost_vnd: number;
      price_vnd: number;
      sale_status: string;
      category_margin_pct: number | null;
    }>();

  let updatedProducts = 0;
  let pausedProducts = 0;

  for (const product of productsRes.results) {
    const offersRes = await db
      .prepare(
        `SELECT o.*, s.adapter_key, s.base_url, s.api_key_encrypted, s.low_balance_threshold_vnd
         FROM product_offers o
         JOIN suppliers s ON s.id = o.supplier_id
         WHERE o.product_id = ?1 AND o.is_active = 1 AND s.is_active = 1
         ORDER BY o.priority ASC`,
      )
      .bind(product.id)
      .all<
        ProductOfferRow & {
          adapter_key: string;
          base_url: string;
          api_key_encrypted: string | null;
          low_balance_threshold_vnd: number;
        }
      >();

    let bestCostVnd: number | null = null;
    for (const offer of offersRes.results) {
      const adapter = getSupplierAdapter(offer.adapter_key);
      if (!adapter) {
        continue;
      }
      const apiKey = offer.api_key_encrypted
        ? await decryptSecret(offer.api_key_encrypted, env.DELIVERY_KEY)
        : '';
      const quote = await adapter.quoteProduct(
        { baseUrl: offer.base_url, apiKey, usdVndRate },
        offer.external_product_id,
      );
      await db
        .prepare(
          `UPDATE product_offers
           SET cost_vnd = ?1, stock_count = ?2, last_checked_at = ?3, last_error = ?4, updated_at = ?3
           WHERE id = ?5`,
        )
        .bind(quote.costVnd, quote.stockCount, nowMs, quote.error ?? null, offer.id)
        .run();

      if (quote.available && (bestCostVnd === null || quote.costVnd < bestCostVnd)) {
        bestCostVnd = quote.costVnd;
      }
    }

    if (bestCostVnd === null) {
      if (product.fulfillment_mode === 'supplier' && offersRes.results.length > 0) {
        await db
          .prepare(
            `UPDATE products
             SET sale_status = 'out_of_stock',
                 pause_reason = 'No supplier offer currently has available stock',
                 updated_at = ?1
             WHERE id = ?2`,
          )
          .bind(nowMs, product.id)
          .run();
        pausedProducts += 1;
      }
      continue;
    }

    const effectiveMargin = product.margin_pct ?? product.category_margin_pct ?? defaultMargin;
    const evaluation = evaluatePriceUpdate({
      pricingMode: product.pricing_mode,
      currentCostVnd: product.cost_vnd,
      newCostVnd: bestCostVnd,
      currentPriceVnd: product.price_vnd,
      effectiveMarginPct: effectiveMargin,
    });

    if (evaluation.changed) {
      await db
        .prepare(
          `UPDATE products
           SET cost_vnd = ?1, price_vnd = ?2, pending_cost_vnd = ?3,
               sale_status = ?4, pause_reason = ?5, updated_at = ?6
           WHERE id = ?7`,
        )
        .bind(
          evaluation.nextCostVnd,
          evaluation.nextPriceVnd,
          evaluation.pendingCostVnd,
          evaluation.nextSaleStatus,
          evaluation.pauseReason,
          nowMs,
          product.id,
        )
        .run();
      updatedProducts += 1;

      if (evaluation.nextSaleStatus !== 'active') {
        pausedProducts += 1;
        await recordAuditLog(db, {
          actorId: null,
          actorRole: 'system',
          severity: 'warn',
          action: 'product_auto_paused',
          entityType: 'product',
          entityId: product.id,
          metadata: {
            productName: product.name,
            reason: evaluation.pauseReason,
            currentCostVnd: product.cost_vnd,
            newCostVnd: bestCostVnd,
          },
          nowMs,
        });
        await sendAdminTelegramAlert(
          env,
          `[PRICING] Product ${product.name} (${product.id}) auto-paused: ${evaluation.pauseReason}`,
        );
      }
    }
  }

  return {
    checkedProducts: productsRes.results.length,
    updatedProducts,
    pausedProducts,
  };
}
