import type { Env, SupplierCapabilityGroup, SupplierPurchaseStatus, WarrantyType } from '../types.ts';
import { createDisplayCode, createId } from '../lib/ids.ts';
import { decryptSecret, encryptSecret } from '../lib/crypto.ts';
import {
  MAX_AUTO_PRICE_VND,
  evaluatePriceUpdate,
  formatVnd,
  roundUpTo1000,
  type PriceEvaluationResult,
} from '../lib/pricing.ts';
import { getSetting } from '../lib/settings.ts';
import { calculateWarrantyExpiresAt } from '../lib/warranty.ts';
import {
  getSupplierAdapter,
  type SupplierCatalogItem,
  type SupplierQuoteResult,
} from '../suppliers/registry.ts';
import { recordAuditLog } from './audit.ts';
import {
  escapeTelegramHtml,
  sendStructuredAdminAlert,
  type TelegramInlineButton,
} from './notifications.ts';
import { dispatchProductBroadcast, notifyCustomerOrderUpdate } from './telegramBroadcast.ts';

export const AUTO_SUPPLIER_OOS_REASON = 'No supplier offer currently has available stock';

const POLL_BACKOFF_MINUTES = [1, 2, 5, 10, 30];
const MAX_POLL_DURATION_MS = 24 * 60 * 60 * 1000;
/** Còn `pending_call` sau ngần này nghĩa là Worker đã dừng giữa chừng; một lượt cron chạy tối đa 15 phút. */
const STALE_CALL_MS = 15 * 60 * 1000;
/** Lần mua có thể vẫn đang được NCC giao, nên phần hàng đó không được mua thêm. */
const IN_FLIGHT_STATUSES = `('pending_call', 'processing', 'uncertain')`;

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
  external_product_name: string;
  priority: number;
  cost_vnd: number;
  original_price: number | null;
  original_currency: string | null;
  stock_count: number | null;
  is_active: number;
}

export interface PurchaseOrderItemContext {
  id: string;
  order_id: string;
  order_code?: string;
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

/** Số món của một dòng đơn đã giao, và số món đang chờ NCC trả kết quả. */
export async function countCoveredUnits(
  db: D1Database,
  orderItemId: string,
): Promise<{ delivered: number; inFlight: number }> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM delivered_items WHERE order_item_id = ?1 AND status = 'active') AS delivered,
         (SELECT COALESCE(SUM(quantity_requested - quantity_delivered), 0) FROM supplier_purchases
          WHERE order_item_id = ?1 AND status IN ${IN_FLIGHT_STATUSES}) AS in_flight`,
    )
    .bind(orderItemId)
    .first<{ delivered: number; in_flight: number }>();
  return { delivered: row?.delivered ?? 0, inFlight: row?.in_flight ?? 0 };
}

/** Phản hồi thô của NCC có thể chứa tài khoản hoặc key vừa mua, nên phải mã hóa như hàng đã giao. */
async function encryptSummary(env: Env, rawSummary: string | undefined): Promise<string | null> {
  return rawSummary ? encryptSecret(rawSummary, env.DELIVERY_KEY) : null;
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
): Promise<{ id: string; code: string }> {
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

  return { id: ticketId, code: ticketCode };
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
 * - Hàng đã giao cộng hàng đang chờ NCC không bao giờ vượt số lượng khách đặt, kể cả khi hai lượt giao chạy cùng lúc.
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
  let escalatedTicketCode: string | null = null;
  const orderLabel = params.orderItem.order_code || params.orderItem.order_id;
  const diagnostics: string[] = [];

  const offersRes = await db
    .prepare(
      `SELECT o.*, s.code AS supplier_code, s.name AS supplier_name, s.adapter_key, s.capability_group,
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
        supplier_name: string;
        adapter_key: string;
        capability_group: SupplierCapabilityGroup;
        base_url: string;
        api_key_encrypted: string | null;
        balance_vnd: number;
        low_balance_threshold_vnd: number;
        retry_on_timeout: number;
      }
    >();

  const [usdVndRate, idrVndRate] = await Promise.all([
    getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(db, 'pricing.idr_vnd_rate', 1.65),
  ]);

  let primaryUnavailable = false;
  let anyOfferAvailable = false;
  let deliveredFromBackupOffer: { priority: number; supplierName: string; stockCount: number | null; costVnd: number } | null = null;
  let sawTransientQuoteError = false;
  let coveredByOtherRun = false;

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
    const ctx = { baseUrl: offer.base_url, apiKey, usdVndRate, idrVndRate };

    // Bước 2: Kiểm tra giá vốn, tồn kho và số dư ví NCC ngay trước khi đặt mua.
    const quote = await adapter.quoteProduct(ctx, offer.external_product_id);
    const isTransient = Boolean(
      quote.transientError || (!quote.available && quote.stockCount === null && quote.error),
    );
    if (isTransient) {
      sawTransientQuoteError = true;
      await db
        .prepare(
          `UPDATE product_offers
           SET last_checked_at = ?1, last_error = ?2, updated_at = ?1
           WHERE id = ?3`,
        )
        .bind(nowMs, quote.error ?? 'Supplier quote failed', offer.id)
        .run();
    } else {
      const nextStock = quote.available ? quote.stockCount : 0;
      const nextCost = quote.costVnd > 0 ? quote.costVnd : offer.cost_vnd;
      const nextOrigPrice =
        quote.originalPrice && quote.originalPrice > 0 ? quote.originalPrice : offer.original_price;
      const nextOrigCurrency =
        quote.originalPrice && quote.originalPrice > 0 && quote.currency
          ? quote.currency
          : offer.original_currency;
      const nextExtName = quote.externalProductName?.trim() || offer.external_product_name;
      await db
        .prepare(
          `UPDATE product_offers
           SET cost_vnd = ?1, original_price = ?2, original_currency = ?3,
               external_product_name = ?4, stock_count = ?5,
               last_checked_at = ?6, last_error = ?7, updated_at = ?6
           WHERE id = ?8`,
        )
        .bind(
          nextCost,
          nextOrigPrice,
          nextOrigCurrency,
          nextExtName,
          nextStock,
          nowMs,
          quote.error ?? null,
          offer.id,
        )
        .run();
    }

    if (!quote.available) {
      if (idx === 0) {
        primaryUnavailable = true;
      }
      diagnostics.push(`${offer.supplier_code}: unavailable (${quote.error ?? 'out of stock'})`);
      continue;
    }
    anyOfferAvailable = true;
    if (quote.costVnd > params.orderItem.unit_price_vnd) {
      diagnostics.push(`${offer.supplier_code}: cost ${quote.costVnd} exceeds paid unit price ${params.orderItem.unit_price_vnd}`);
      continue;
    }

    const balance = await adapter.getBalance(ctx);
    const hasNumericBalance =
      balance.ok &&
      !balance.unsupported &&
      Number.isFinite(balance.balanceVnd) &&
      balance.balanceVnd < Number.MAX_SAFE_INTEGER;
    if (hasNumericBalance) {
      await db
        .prepare(
          `UPDATE suppliers
           SET balance_vnd = ?1, balance_original = ?2, balance_currency = ?3,
               balance_error = NULL, last_synced_at = ?4, updated_at = ?4
           WHERE id = ?5`,
        )
        .bind(
          Math.max(0, Math.round(balance.balanceVnd)),
          balance.originalBalance ?? null,
          balance.currency ?? null,
          nowMs,
          offer.supplier_id,
        )
        .run();
    }
    const maxAffordableQty =
      quote.costVnd > 0 ? Math.floor(balance.balanceVnd / quote.costVnd) : remaining;
    if (hasNumericBalance && balance.balanceVnd < offer.low_balance_threshold_vnd) {
      await sendStructuredAdminAlert(env, {
        icon: '⚠️',
        title: 'SỐ DƯ NHÀ CUNG CẤP THẤP',
        fields: [
          { label: 'Nhà cung cấp', value: `${offer.supplier_name} (${offer.supplier_code})` },
          { label: 'Số dư hiện tại', value: formatVnd(balance.balanceVnd) },
          { label: 'Ngưỡng cảnh báo', value: formatVnd(offer.low_balance_threshold_vnd) },
        ],
        action: 'Nạp thêm số dư',
        actionLabel: 'Quản trị → Nhà cung cấp',
        actionPath: '/admin/suppliers',
        buttons: [[{ text: '🔄 Kiểm tra lại số dư', callback_data: `sb:${offer.supplier_id}` }]],
      });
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
    const attempts = await db
      .prepare('SELECT COUNT(*) AS cnt FROM supplier_purchases WHERE order_item_id = ?1')
      .bind(params.orderItem.id)
      .first<{ cnt: number }>();
    const purchaseKey = `td_${params.orderItem.id}_${offer.id}_${attempts?.cnt ?? 0}`;
    const claimed = await db
      .prepare(
        `INSERT INTO supplier_purchases (
          id, order_id, order_item_id, offer_id, supplier_id, purchase_key,
          external_product_id, quantity_requested, quantity_delivered, unit_cost_vnd,
          total_cost_vnd, status, retry_count, created_at, updated_at
        )
        SELECT ?1, ?2, oi.id, ?4, ?5, ?6, ?7, ?8, 0, ?9, 0, 'pending_call', 0, ?10, ?10
        FROM order_items oi
        WHERE oi.id = ?3
          AND oi.quantity >= ?8
            + (SELECT COUNT(*) FROM delivered_items WHERE order_item_id = oi.id AND status = 'active')
            + (SELECT COALESCE(SUM(quantity_requested - quantity_delivered), 0) FROM supplier_purchases
               WHERE order_item_id = oi.id AND status IN ${IN_FLIGHT_STATUSES})
        ON CONFLICT (purchase_key) DO NOTHING
        RETURNING id`,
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
      .first<{ id: string }>();
    if (!claimed) {
      // Một lượt giao khác đang mua phần này.
      coveredByOtherRun = true;
      break;
    }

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
          await encryptSummary(env, result.rawSummary),
          result.error ?? null,
          nowMs,
          purchaseId,
        )
        .run();

      if (quote.stockCount !== null && quote.stockCount >= 0) {
        const nextStockCount = Math.max(0, quote.stockCount - payloads.length);
        await db
          .prepare('UPDATE product_offers SET stock_count = ?1, updated_at = ?2 WHERE id = ?3')
          .bind(nextStockCount, nowMs, offer.id)
          .run();
      }
      if (idx > 0 && primaryUnavailable && payloads.length > 0 && !deliveredFromBackupOffer) {
        deliveredFromBackupOffer = {
          priority: offer.priority,
          supplierName: offer.supplier_name,
          stockCount: quote.stockCount !== null ? Math.max(0, quote.stockCount - payloads.length) : null,
          costVnd: unitCost,
        };
      }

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
        .bind(result.supplierOrderId ?? null, nextPollAt, await encryptSummary(env, result.rawSummary), nowMs, purchaseId)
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
        .bind(result.error ?? 'Supplier rejected order', await encryptSummary(env, result.rawSummary), nowMs, purchaseId)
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
      const ticket = await createFulfillmentTicket(db, {
        userId: params.userId,
        orderId: params.orderItem.order_id,
        orderItemId: params.orderItem.id,
        supplierId: offer.supplier_id,
        priority: 'urgent',
        subject: `Kiểm tra giao dịch NCC không rõ kết quả (${offer.supplier_code})`,
        description: `Lần mua purchase_key=${purchaseKey} gặp lỗi kết nối hoặc không rõ kết quả: ${result.error ?? 'timeout'}. Hệ thống đã khóa KHÔNG mua trùng và sẽ tự dò lại trạng thái.`,
        nowMs,
      });
      escalatedTicketId = ticket.id;
      escalatedTicketCode = ticket.code;
      await sendStructuredAdminAlert(env, {
        icon: '🚨',
        title: 'GIAO DỊCH NCC KHÔNG RÕ KẾT QUẢ',
        fields: [
          { label: 'Nhà cung cấp', value: `${offer.supplier_name} (${offer.supplier_code})` },
          { label: 'Sản phẩm', value: params.orderItem.product_name },
          { label: 'Mã đơn', value: orderLabel, code: true },
          { label: 'Mã giao dịch', value: purchaseKey, code: true },
          { label: 'Ticket', value: ticket.code, code: true },
          { label: 'Xử lý tự động', value: 'Đã khóa mua trùng và sẽ tự dò lại trạng thái' },
        ],
        action: 'Theo dõi xử lý',
        actionLabel: 'Quản trị → Ticket',
        actionPath: '/admin/tickets',
      });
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
    const ticket = await createFulfillmentTicket(db, {
      userId: params.userId,
      orderId: params.orderItem.order_id,
      orderItemId: params.orderItem.id,
      supplierId: offer.supplier_id,
      priority: 'urgent',
      subject: `Sự cố NCC không có API tra cứu (${offer.supplier_code})`,
      description: `Lần mua purchase_key=${purchaseKey} bị gián đoạn kết nối và NCC không hỗ trợ tra cứu lại. Admin cần kiểm tra trực tiếp trên trang NCC.`,
      nowMs,
    });
    escalatedTicketId = ticket.id;
    escalatedTicketCode = ticket.code;
    await sendStructuredAdminAlert(env, {
      icon: '🚨',
      title: 'SỰ CỐ NCC · CẦN KIỂM TRA THỦ CÔNG',
      fields: [
        { label: 'Nhà cung cấp', value: `${offer.supplier_name} (${offer.supplier_code})` },
        { label: 'Sản phẩm', value: params.orderItem.product_name },
        { label: 'Mã đơn', value: orderLabel, code: true },
        { label: 'Mã giao dịch', value: purchaseKey, code: true },
        { label: 'Ticket', value: ticket.code, code: true },
        { label: 'Lý do', value: 'Gián đoạn kết nối và NCC không có API tra cứu lại' },
      ],
      action: 'Kiểm tra trên trang NCC rồi xử lý',
      actionLabel: 'Quản trị → Ticket',
      actionPath: '/admin/tickets',
      buttons: [
        [{ text: '🔄 Đã check NCC · Giao lại', callback_data: `oc:${params.orderItem.order_id}` }],
      ],
    });
    pendingCount += buyQty;
    remaining -= buyQty;
    break;
  }

  if (deliveredFromBackupOffer && offersRes.results[0]) {
    const primary = offersRes.results[0];
    const backupStockLabel =
      deliveredFromBackupOffer.stockCount === null ? 'Còn hàng' : String(deliveredFromBackupOffer.stockCount);
    await recordAuditLog(db, {
      actorId: null,
      actorRole: 'system',
      severity: 'warn',
      action: 'product_supplier_fallback_active',
      entityType: 'product',
      entityId: params.orderItem.product_id,
      metadata: {
        productName: params.orderItem.product_name,
        primarySupplier: primary.supplier_name,
        backupSupplier: deliveredFromBackupOffer.supplierName,
        backupPriority: deliveredFromBackupOffer.priority,
        backupCostVnd: deliveredFromBackupOffer.costVnd,
      },
      nowMs,
    });
    await sendStructuredAdminAlert(env, {
      icon: '🔁',
      title: 'CHUYỂN NGUỒN DỰ PHÒNG KHI GIAO ĐƠN',
      fields: [
        { label: 'Sản phẩm', value: params.orderItem.product_name },
        { label: 'Mã đơn', value: orderLabel, code: true },
        { label: 'Nguồn chính hết', value: `#${primary.priority} ${primary.supplier_name}` },
        {
          label: 'Nguồn dự phòng',
          value: `#${deliveredFromBackupOffer.priority} ${deliveredFromBackupOffer.supplierName}`,
        },
        { label: 'Tồn dự phòng', value: backupStockLabel },
        { label: 'Giá vốn dự phòng', value: formatVnd(deliveredFromBackupOffer.costVnd) },
      ],
      action: 'Kiểm tra giá vốn và biên lãi',
      actionLabel: 'Quản trị → Sản phẩm',
      actionPath: '/admin/products',
    });
  }

  // Bước 6: Kiểm tra lại nếu toàn bộ nguồn NCC đang bật đã về tồn kho 0 sau giao dịch.
  let allOffersConfirmedEmpty = offersRes.results.length > 0 && !anyOfferAvailable && !sawTransientQuoteError;
  if (!allOffersConfirmedEmpty && offersRes.results.length > 0 && !sawTransientQuoteError) {
    const stockSummary = await db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN o.stock_count IS NULL OR o.stock_count > 0 THEN 1 ELSE 0 END) AS in_stock
         FROM product_offers o
         JOIN suppliers s ON s.id = o.supplier_id
         WHERE o.product_id = ?1 AND o.is_active = 1 AND s.is_active = 1`,
      )
      .bind(params.orderItem.product_id)
      .first<{ total: number; in_stock: number }>();
    if (Number(stockSummary?.total ?? 0) > 0 && Number(stockSummary?.in_stock ?? 0) === 0) {
      allOffersConfirmedEmpty = true;
    }
  }

  let markedOutOfStock = false;
  if (allOffersConfirmedEmpty) {
    const productMeta = await db
      .prepare(
        `SELECT p.name, p.sale_status, p.fulfillment_mode,
                (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id AND s.status = 'available') AS stock_available
         FROM products p
         WHERE p.id = ?1`,
      )
      .bind(params.orderItem.product_id)
      .first<{ name: string; sale_status: string; fulfillment_mode: string; stock_available: number }>();

    if (
      productMeta &&
      productMeta.sale_status === 'active' &&
      (productMeta.fulfillment_mode === 'supplier' ||
        (productMeta.fulfillment_mode === 'stock_then_supplier' && Number(productMeta.stock_available) <= 0))
    ) {
      await db
        .prepare(
          `UPDATE products
           SET sale_status = 'out_of_stock',
               pause_reason = ?1,
               updated_at = ?2
           WHERE id = ?3`,
        )
        .bind(AUTO_SUPPLIER_OOS_REASON, nowMs, params.orderItem.product_id)
        .run();
      markedOutOfStock = true;
      await recordAuditLog(db, {
        actorId: null,
        actorRole: 'system',
        severity: 'warn',
        action: 'product_out_of_stock',
        entityType: 'product',
        entityId: params.orderItem.product_id,
        metadata: {
          productName: productMeta.name,
          reason: AUTO_SUPPLIER_OOS_REASON,
          orderId: params.orderItem.order_id,
        },
        nowMs,
      });
    }
  }

  if (remaining > 0 && !escalatedTicketId && !coveredByOtherRun) {
    const ticket = await createFulfillmentTicket(db, {
      userId: params.userId,
      orderId: params.orderItem.order_id,
      orderItemId: params.orderItem.id,
      priority: 'high',
      subject: `Hết nguồn giao ${remaining} sản phẩm ${params.orderItem.product_name}`,
      description: `Tất cả nguồn NCC đều không thể giao đủ ${params.quantityNeeded} sản phẩm (còn thiếu ${remaining}). Theo chính sách, hệ thống không tự hoàn ví. Chi tiết: ${diagnostics.join('; ') || 'chưa gắn NCC khả dụng'}.`,
      nowMs,
    });
    escalatedTicketId = ticket.id;
    escalatedTicketCode = ticket.code;
    await sendStructuredAdminAlert(env, {
      icon: '🚨',
      title: 'HẾT NGUỒN NCC KHI GIAO ĐƠN',
      fields: [
        { label: 'Sản phẩm', value: params.orderItem.product_name },
        { label: 'Mã đơn', value: orderLabel, code: true },
        { label: 'Còn thiếu', value: String(remaining) },
        { label: 'Ticket', value: escalatedTicketCode ?? ticket.code, code: true },
        {
          label: 'Trạng thái web',
          value: markedOutOfStock
            ? 'Đã tự động chuyển sang Hết hàng'
            : 'Chưa đổi trạng thái bán',
        },
      ],
      action: 'Xử lý giao bù hoặc bổ sung nguồn',
      actionLabel: 'Quản trị → Ticket',
      actionPath: '/admin/tickets',
      buttons: [[{ text: '🔄 Thử giao lại đơn', callback_data: `or:${params.orderItem.order_id}` }]],
    });
  } else if (markedOutOfStock) {
    await sendStructuredAdminAlert(env, {
      icon: '⚠️',
      title: 'SẢN PHẨM TỰ CHUYỂN HẾT HÀNG',
      fields: [
        { label: 'Sản phẩm', value: params.orderItem.product_name },
        { label: 'Mã đơn cuối', value: orderLabel, code: true },
        { label: 'Nguyên nhân', value: 'Đã bán hết đơn vị cuối cùng từ nguồn NCC' },
      ],
      action: 'Thêm nguồn NCC hoặc chờ nhập hàng',
      actionLabel: 'Quản trị → Sản phẩm',
      actionPath: '/admin/products',
      buttons: [
        [{ text: '🔄 Đồng bộ lại NCC', callback_data: `ps:${params.orderItem.product_id}` }],
      ],
    });
  }

  return {
    deliveredCount,
    remainingCount: remaining,
    totalCostVnd,
    pendingCount,
    escalatedTicketId,
  };
}

interface PendingPurchaseRow {
  id: string;
  status: SupplierPurchaseStatus;
  order_id: string;
  order_code: string;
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
  supplier_name: string;
  product_id: string;
  product_name: string;
  unit_price_vnd: number;
  warranty_type: WarrantyType;
  warranty_duration: number;
  customer_input_value: string | null;
  user_id: string;
}

/** Chuyển một lần mua chưa rõ kết quả cho admin; hệ thống không tự hỏi lại lần mua này nữa. */
async function escalatePurchase(
  env: Env,
  row: PendingPurchaseRow,
  reason: { subject: string; description: string },
  nowMs: number,
): Promise<void> {
  await env.DB.prepare(
    `UPDATE supplier_purchases SET status = 'escalated_ticket', next_poll_at = NULL, updated_at = ?1 WHERE id = ?2`,
  )
    .bind(nowMs, row.id)
    .run();
  const ticket = await createFulfillmentTicket(env.DB, {
    userId: row.user_id,
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    supplierId: row.supplier_id,
    priority: 'urgent',
    ...reason,
    nowMs,
  });
  await sendStructuredAdminAlert(env, {
    icon: '🚨',
    title: 'GIAO DỊCH NCC CẦN XÁC MINH',
    fields: [
      { label: 'Sự cố', value: reason.subject },
      { label: 'Nhà cung cấp', value: `${row.supplier_name} (${row.supplier_code})` },
      { label: 'Sản phẩm', value: row.product_name },
      { label: 'Mã đơn', value: row.order_code || row.order_id, code: true },
      { label: 'Mã giao dịch', value: row.purchase_key, code: true },
      { label: 'Ticket', value: ticket.code, code: true },
    ],
    action: 'Kiểm tra trên trang NCC trước khi thử giao lại',
    actionLabel: 'Quản trị → Lần mua NCC',
    actionPath: '/admin/supplier-purchases',
    buttons: [[{ text: '🔄 Đã check NCC · Giao lại', callback_data: `oc:${row.order_id}` }]],
  });
}

/** Hỏi lại một lần mua; trả về 'waiting' khi NCC chưa có kết quả. */
async function pollPurchase(
  env: Env,
  row: PendingPurchaseRow,
  nowMs: number,
): Promise<'completed' | 'escalated' | 'waiting'> {
  const db = env.DB;
  if (row.status === 'pending_call') {
    await escalatePurchase(
      env,
      row,
      {
        subject: `Lần mua NCC bị gián đoạn (${row.supplier_code})`,
        description: `Hệ thống dừng giữa lúc gọi ${row.supplier_code}, chưa rõ đã mua được hay chưa (purchase_key=${row.purchase_key}). Admin vui lòng kiểm tra trên trang NCC trước khi thử giao lại.`,
      },
      nowMs,
    );
    return 'escalated';
  }
  if (nowMs - row.created_at > MAX_POLL_DURATION_MS) {
    await escalatePurchase(
      env,
      row,
      {
        subject: `Đơn NCC quá 24 giờ chưa hoàn tất (${row.supplier_code})`,
        description: `Giao dịch purchase_key=${row.purchase_key} đã quá 24 giờ chưa nhận đủ hàng từ ${row.supplier_code}. Admin vui lòng kiểm tra trực tiếp.`,
      },
      nowMs,
    );
    return 'escalated';
  }

  const adapter = getSupplierAdapter(row.adapter_key);
  if (!adapter) {
    throw new Error(`Adapter not registered: ${row.adapter_key}`);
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
             total_cost_vnd = ?4, next_poll_at = NULL, last_error = NULL, updated_at = ?5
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
    await notifyCustomerOrderUpdate(env, row.order_id, {
      heading: '📦 <b>ĐƠN HÀNG ĐÃ ĐƯỢC GIAO</b>',
      nowMs,
    });
    return 'completed';
  }
  return 'waiting';
}

/**
 * Tự động hỏi lại các giao dịch NCC đang processing hoặc uncertain theo lịch backoff (1, 2, 5, 10, 30 phút).
 * Mỗi lần mua được xử lý riêng, nên một NCC lỗi không giữ chân các đơn khác.
 */
export async function pollPendingSupplierPurchases(
  env: Env,
  nowMs: number = Date.now(),
): Promise<{ polled: number; completed: number; escalated: number }> {
  const db = env.DB;
  const rows = await db
    .prepare(
      `SELECT p.*, s.adapter_key, s.base_url, s.api_key_encrypted,
              s.code AS supplier_code, s.name AS supplier_name,
              oi.product_id, oi.product_name, oi.unit_price_vnd, oi.warranty_type,
              oi.warranty_duration, oi.customer_input_value, o.user_id, o.order_code
       FROM supplier_purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       JOIN order_items oi ON oi.id = p.order_item_id
       JOIN orders o ON o.id = p.order_id
       WHERE (p.status IN ('processing', 'uncertain') AND (p.next_poll_at IS NULL OR p.next_poll_at <= ?1))
          OR (p.status = 'pending_call' AND p.updated_at <= ?2)
       ORDER BY p.next_poll_at ASC
       LIMIT 30`,
    )
    .bind(nowMs, nowMs - STALE_CALL_MS)
    .all<PendingPurchaseRow>();

  let completed = 0;
  let escalated = 0;

  for (const row of rows.results) {
    let lookupError: string | null = null;
    try {
      const outcome = await pollPurchase(env, row, nowMs);
      if (outcome === 'completed') {
        completed += 1;
        continue;
      }
      if (outcome === 'escalated') {
        escalated += 1;
        continue;
      }
    } catch (error) {
      lookupError = error instanceof Error ? error.message : String(error);
      console.error('Supplier purchase lookup failed', { purchaseId: row.id, error: lookupError });
    }

    const nextRetry = row.retry_count + 1;
    await db
      .prepare(
        `UPDATE supplier_purchases
         SET retry_count = ?1, next_poll_at = ?2, last_error = COALESCE(?3, last_error), updated_at = ?4
         WHERE id = ?5`,
      )
      .bind(nextRetry, nowMs + getNextPollDelayMs(nextRetry), lookupError, nowMs, row.id)
      .run();
  }

  return { polled: rows.results.length, completed, escalated };
}

type CachedSupplierCatalog =
  | { ok: true; byId: Map<string, SupplierCatalogItem> }
  | { ok: false; error: string };

interface SyncProductTarget {
  id: string;
  name: string;
  fulfillment_mode: string;
  pricing_mode: 'auto_margin' | 'fixed';
  margin_pct: number | null;
  cost_vnd: number;
  price_vnd: number;
  sale_status: string;
  pause_reason: string | null;
  category_margin_pct: number | null;
  stock_available: number;
  total_offers_count: number;
}

interface SyncOfferResult {
  offer: ProductOfferRow & {
    supplier_code: string;
    supplier_name: string;
    adapter_key: string;
    base_url: string;
    api_key_encrypted: string | null;
    low_balance_threshold_vnd: number;
  };
  available: boolean;
  stockCount: number | null;
  costVnd: number;
  prevStockCount: number | null;
}

function formatOfferStockLabel(stockCount: number | null, available: boolean): string {
  if (!available || stockCount === 0) return '0 (Hết)';
  if (stockCount === null) return 'Còn hàng';
  return String(stockCount);
}

/** Đồng bộ toàn bộ nguồn NCC của một sản phẩm dùng bộ nhớ đệm catalog theo từng NCC trong một lượt chạy. */
async function notifyPricingAutoPaused(
  env: Env,
  product: SyncProductTarget,
  supplierName: string,
  newCostVnd: number,
  effectiveMargin: number,
  evaluation: PriceEvaluationResult,
): Promise<void> {
  const suggestedPriceVnd = roundUpTo1000(newCostVnd * (1 + Math.max(0, effectiveMargin) / 100));
  const isLossRisk = evaluation.nextSaleStatus === 'paused_loss_risk';

  let costValueHtml: string;
  if (product.cost_vnd > 0) {
    const diff = newCostVnd - product.cost_vnd;
    const pct = Math.round((Math.abs(diff) / product.cost_vnd) * 100);
    const direction = diff >= 0 ? 'tăng' : 'giảm';
    costValueHtml = `${escapeTelegramHtml(formatVnd(product.cost_vnd))} → <b>${escapeTelegramHtml(formatVnd(newCostVnd))}</b> (${direction} ${pct}%)`;
  } else {
    costValueHtml = escapeTelegramHtml(formatVnd(newCostVnd));
  }

  const priceModeLabel =
    product.pricing_mode === 'fixed' ? 'giá cố định' : `tự tính lãi ${effectiveMargin}%`;
  const canSuggestPrice =
    suggestedPriceVnd > 0 &&
    suggestedPriceVnd <= MAX_AUTO_PRICE_VND &&
    suggestedPriceVnd >= newCostVnd;

  const buttons: TelegramInlineButton[][] = [];
  if (product.pricing_mode === 'auto_margin') {
    if (canSuggestPrice) {
      buttons.push([
        {
          text: `✅ Duyệt & bán ${formatVnd(suggestedPriceVnd)}`,
          callback_data: `pa:${product.id}:${suggestedPriceVnd}`,
        },
      ]);
    }
  } else if (product.price_vnd >= newCostVnd) {
    buttons.push([
      {
        text: `✅ Duyệt vốn · giữ ${formatVnd(product.price_vnd)}`,
        callback_data: `pk:${product.id}`,
      },
    ]);
  } else if (canSuggestPrice) {
    buttons.push([
      {
        text: `✅ Tăng giá lên ${formatVnd(suggestedPriceVnd)}`,
        callback_data: `pa:${product.id}:${suggestedPriceVnd}`,
      },
    ]);
  }
  buttons.push([{ text: '⏸️ Chuyển hết hàng', callback_data: `po:${product.id}` }]);

  const showSuggestedPrice =
    canSuggestPrice && (product.pricing_mode === 'auto_margin' || newCostVnd > product.price_vnd);

  await sendStructuredAdminAlert(env, {
    icon: '⚠️',
    title: isLossRisk
      ? 'TẠM NGỪNG BÁN · NGUY CƠ BÁN LỖ'
      : 'TẠM NGỪNG BÁN · GIÁ VỐN BIẾN ĐỘNG',
    fields: [
      { label: 'Sản phẩm', value: product.name },
      { label: 'Nhà cung cấp', value: supplierName },
      { label: 'Giá vốn', value: costValueHtml, rawHtml: true },
      { label: 'Giá bán hiện tại', value: `${formatVnd(product.price_vnd)} (${priceModeLabel})` },
      ...(showSuggestedPrice
        ? [
            {
              label: 'Giá bán đề xuất',
              value: `<b>${escapeTelegramHtml(formatVnd(suggestedPriceVnd))}</b>`,
              rawHtml: true,
            },
          ]
        : []),
      { label: 'Lý do', value: evaluation.pauseReason ?? 'Cần admin kiểm tra lại giá' },
      { label: 'Mã SP', value: product.id, code: true },
    ],
    action: 'Duyệt trực tiếp bằng nút bên dưới hoặc xem',
    actionLabel: 'Quản trị → Sản phẩm',
    actionPath: '/admin/products',
    buttons,
  });
}

async function syncProductOffersInternal(
  env: Env,
  product: SyncProductTarget,
  catalogCache: Map<string, CachedSupplierCatalog>,
  rates: { defaultMargin: number; usdVndRate: number; idrVndRate: number },
  nowMs: number,
): Promise<{
  updated: boolean;
  paused: boolean;
  restocked: boolean;
  checkedOffers: number;
  availableOffers: number;
  saleStatus: string;
}> {
  const db = env.DB;
  const offersRes = await db
    .prepare(
      `SELECT o.*, s.code AS supplier_code, s.name AS supplier_name, s.adapter_key,
              s.base_url, s.api_key_encrypted, s.low_balance_threshold_vnd
       FROM product_offers o
       JOIN suppliers s ON s.id = o.supplier_id
       WHERE o.product_id = ?1 AND o.is_active = 1 AND s.is_active = 1
       ORDER BY o.priority ASC, o.cost_vnd ASC`,
    )
    .bind(product.id)
    .all<SyncOfferResult['offer']>();

  if (product.total_offers_count === 0) {
    return {
      updated: false,
      paused: false,
      restocked: false,
      checkedOffers: 0,
      availableOffers: 0,
      saleStatus: product.sale_status,
    };
  }

  // Trường hợp mọi nguồn NCC liên kết đều đang bị tắt/ẩn.
  if (offersRes.results.length === 0) {
    if (
      product.sale_status === 'active' &&
      (product.fulfillment_mode === 'supplier' ||
        (product.fulfillment_mode === 'stock_then_supplier' && Number(product.stock_available) <= 0))
    ) {
      await db
        .prepare(
          `UPDATE products
           SET sale_status = 'out_of_stock',
               pause_reason = ?1,
               updated_at = ?2
           WHERE id = ?3`,
        )
        .bind(AUTO_SUPPLIER_OOS_REASON, nowMs, product.id)
        .run();
      await recordAuditLog(db, {
        actorId: null,
        actorRole: 'system',
        severity: 'warn',
        action: 'product_out_of_stock',
        entityType: 'product',
        entityId: product.id,
        metadata: { productName: product.name, reason: AUTO_SUPPLIER_OOS_REASON },
        nowMs,
      });
      await sendStructuredAdminAlert(env, {
        icon: '⚠️',
        title: 'SẢN PHẨM TỰ CHUYỂN HẾT HÀNG',
        fields: [
          { label: 'Sản phẩm', value: product.name },
          { label: 'Nguyên nhân', value: 'Không còn nguồn NCC nào đang bật' },
        ],
        action: 'Kiểm tra nguồn NCC',
        actionLabel: 'Quản trị → Sản phẩm',
        actionPath: '/admin/products',
        buttons: [[{ text: '🔄 Đồng bộ lại NCC', callback_data: `ps:${product.id}` }]],
      });
      return {
        updated: false,
        paused: true,
        restocked: false,
        checkedOffers: 0,
        availableOffers: 0,
        saleStatus: 'out_of_stock',
      };
    }
    return {
      updated: false,
      paused: false,
      restocked: false,
      checkedOffers: 0,
      availableOffers: 0,
      saleStatus: product.sale_status,
    };
  }

  const offerResults: SyncOfferResult[] = [];
  let hadTransientError = false;

  for (const offer of offersRes.results) {
    const adapter = getSupplierAdapter(offer.adapter_key);
    if (!adapter) {
      hadTransientError = true;
      await db
        .prepare(
          `UPDATE product_offers SET last_checked_at = ?1, last_error = ?2, updated_at = ?1 WHERE id = ?3`,
        )
        .bind(nowMs, `Adapter ${offer.adapter_key} not registered`, offer.id)
        .run();
      continue;
    }

    const apiKey = offer.api_key_encrypted
      ? await decryptSecret(offer.api_key_encrypted, env.DELIVERY_KEY)
      : '';
    const ctx = {
      baseUrl: offer.base_url,
      apiKey,
      usdVndRate: rates.usdVndRate,
      idrVndRate: rates.idrVndRate,
      timeoutMs: 8_000,
    };

    let quote: SupplierQuoteResult;
    if (typeof adapter.listCatalog === 'function') {
      let cached = catalogCache.get(offer.supplier_id);
      if (!cached) {
        try {
          const catalogItems = await adapter.listCatalog(ctx);
          const byId = new Map<string, SupplierCatalogItem>();
          for (const item of catalogItems) {
            byId.set(String(item.externalProductId), item);
          }
          cached = { ok: true, byId };
        } catch (error) {
          cached = { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
        catalogCache.set(offer.supplier_id, cached);
      }

      if (!cached.ok) {
        quote = {
          available: false,
          costVnd: 0,
          stockCount: null,
          currency: 'VND',
          transientError: true,
          error: cached.error,
        };
      } else {
        const found = cached.byId.get(String(offer.external_product_id));
        if (!found) {
          quote = {
            available: false,
            costVnd: 0,
            stockCount: 0,
            currency: 'VND',
            error: `Product ${offer.external_product_id} not found in supplier catalog`,
          };
        } else {
          quote = {
            available: found.available,
            costVnd: found.costVnd,
            originalPrice: found.originalPrice,
            currency: found.currency,
            stockCount: found.available ? found.stockCount : 0,
            externalProductName: found.name,
          };
        }
      }
    } else {
      quote = await adapter.quoteProduct(ctx, offer.external_product_id);
    }

    const isTransient = Boolean(
      quote.transientError || (!quote.available && quote.stockCount === null && quote.error),
    );
    if (isTransient) {
      hadTransientError = true;
      await db
        .prepare(
          `UPDATE product_offers SET last_checked_at = ?1, last_error = ?2, updated_at = ?1 WHERE id = ?3`,
        )
        .bind(nowMs, quote.error ?? 'Supplier check failed', offer.id)
        .run();
      continue;
    }

    const nextStockCount = quote.available ? quote.stockCount : 0;
    const nextCostVnd = quote.costVnd > 0 ? quote.costVnd : offer.cost_vnd;
    const nextOriginalPrice =
      quote.originalPrice && quote.originalPrice > 0 ? quote.originalPrice : offer.original_price;
    const nextOriginalCurrency =
      quote.originalPrice && quote.originalPrice > 0 && quote.currency
        ? quote.currency
        : offer.original_currency;
    const nextExternalName = quote.externalProductName?.trim() || offer.external_product_name;

    await db
      .prepare(
        `UPDATE product_offers
         SET cost_vnd = ?1, original_price = ?2, original_currency = ?3,
             external_product_name = ?4, stock_count = ?5,
             last_checked_at = ?6, last_error = ?7, updated_at = ?6
         WHERE id = ?8`,
      )
      .bind(
        nextCostVnd,
        nextOriginalPrice,
        nextOriginalCurrency,
        nextExternalName,
        nextStockCount,
        nowMs,
        quote.error ?? null,
        offer.id,
      )
      .run();

    offerResults.push({
      offer,
      available: quote.available,
      stockCount: nextStockCount,
      costVnd: nextCostVnd,
      prevStockCount: offer.stock_count,
    });
  }

  const availableResults = offerResults.filter((r) => r.available);
  const selectedAvailable = availableResults[0] ?? null;

  // Nhánh A: Không còn nguồn NCC nào có hàng.
  if (!selectedAvailable) {
    if (
      !hadTransientError &&
      product.sale_status === 'active' &&
      (product.fulfillment_mode === 'supplier' ||
        (product.fulfillment_mode === 'stock_then_supplier' && Number(product.stock_available) <= 0))
    ) {
      await db
        .prepare(
          `UPDATE products
           SET sale_status = 'out_of_stock',
               pause_reason = ?1,
               updated_at = ?2
           WHERE id = ?3`,
        )
        .bind(AUTO_SUPPLIER_OOS_REASON, nowMs, product.id)
        .run();

      const offerSummary = offerResults
        .map((r) => `#${r.offer.priority} ${r.offer.supplier_name}: ${formatOfferStockLabel(r.stockCount, r.available)}`)
        .join(', ');
      await recordAuditLog(db, {
        actorId: null,
        actorRole: 'system',
        severity: 'warn',
        action: 'product_out_of_stock',
        entityType: 'product',
        entityId: product.id,
        metadata: { productName: product.name, reason: AUTO_SUPPLIER_OOS_REASON, offerSummary },
        nowMs,
      });
      await sendStructuredAdminAlert(env, {
        icon: '⚠️',
        title: 'SẢN PHẨM TỰ CHUYỂN HẾT HÀNG',
        fields: [
          { label: 'Sản phẩm', value: product.name },
          { label: 'Nguyên nhân', value: 'Tất cả nguồn NCC đều hết hàng' },
          { label: 'Chi tiết nguồn', value: offerSummary },
        ],
        action: 'Kiểm tra nguồn NCC',
        actionLabel: 'Quản trị → Sản phẩm',
        actionPath: '/admin/products',
        buttons: [[{ text: '🔄 Đồng bộ lại NCC', callback_data: `ps:${product.id}` }]],
      });
      return {
        updated: false,
        paused: true,
        restocked: false,
        checkedOffers: offerResults.length,
        availableOffers: 0,
        saleStatus: 'out_of_stock',
      };
    }

    return {
      updated: false,
      paused: false,
      restocked: false,
      checkedOffers: offerResults.length,
      availableOffers: 0,
      saleStatus: product.sale_status,
    };
  }

  // Nhánh B: Phát hiện chuyển từ nguồn chính sang nguồn dự phòng (chỉ báo 1 lần khi nguồn chính vừa hết).
  const primaryResult = offerResults[0];
  if (
    product.sale_status === 'active' &&
    primaryResult &&
    primaryResult.offer.id !== selectedAvailable.offer.id &&
    !primaryResult.available &&
    (primaryResult.prevStockCount === null || primaryResult.prevStockCount > 0)
  ) {
    const stockLabel = formatOfferStockLabel(selectedAvailable.stockCount, selectedAvailable.available);
    await recordAuditLog(db, {
      actorId: null,
      actorRole: 'system',
      severity: 'warn',
      action: 'product_supplier_fallback_active',
      entityType: 'product',
      entityId: product.id,
      metadata: {
        productName: product.name,
        primarySupplier: primaryResult.offer.supplier_name,
        backupSupplier: selectedAvailable.offer.supplier_name,
        backupPriority: selectedAvailable.offer.priority,
        backupStock: selectedAvailable.stockCount,
        backupCostVnd: selectedAvailable.costVnd,
      },
      nowMs,
    });
    await sendStructuredAdminAlert(env, {
      icon: '🔁',
      title: 'ĐANG DÙNG NGUỒN NCC DỰ PHÒNG',
      fields: [
        { label: 'Sản phẩm', value: product.name },
        {
          label: 'Nguồn chính hết',
          value: `#${primaryResult.offer.priority} ${primaryResult.offer.supplier_name}`,
        },
        {
          label: 'Nguồn dự phòng',
          value: `#${selectedAvailable.offer.priority} ${selectedAvailable.offer.supplier_name}`,
        },
        { label: 'Tồn dự phòng', value: stockLabel },
        { label: 'Giá vốn mới', value: formatVnd(selectedAvailable.costVnd) },
        { label: 'Trạng thái web', value: 'Vẫn đang mở bán bình thường' },
      ],
      action: 'Xem lại biên lãi',
      actionLabel: 'Quản trị → Sản phẩm',
      actionPath: '/admin/products',
    });
  }

  // Không tự động mở bán lại sản phẩm đã bị admin tắt hết hàng thủ công.
  if (product.sale_status === 'out_of_stock' && product.pause_reason !== AUTO_SUPPLIER_OOS_REASON) {
    return {
      updated: false,
      paused: false,
      restocked: false,
      checkedOffers: offerResults.length,
      availableOffers: availableResults.length,
      saleStatus: product.sale_status,
    };
  }

  const effectiveMargin = product.margin_pct ?? product.category_margin_pct ?? rates.defaultMargin;
  const evaluation =
    selectedAvailable.costVnd > 0
      ? evaluatePriceUpdate({
          pricingMode: product.pricing_mode,
          currentCostVnd: product.cost_vnd,
          newCostVnd: selectedAvailable.costVnd,
          currentPriceVnd: product.price_vnd,
          effectiveMarginPct: effectiveMargin,
        })
      : {
          nextCostVnd: product.cost_vnd,
          nextPriceVnd: product.price_vnd,
          pendingCostVnd: null,
          nextSaleStatus: 'active' as const,
          pauseReason: null,
          changed: false,
        };

  if (product.sale_status === 'out_of_stock' && product.pause_reason === AUTO_SUPPLIER_OOS_REASON) {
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

    const stockLabel = formatOfferStockLabel(selectedAvailable.stockCount, selectedAvailable.available);
    if (evaluation.nextSaleStatus === 'active') {
      await recordAuditLog(db, {
        actorId: null,
        actorRole: 'system',
        severity: 'info',
        action: 'product_supplier_restocked',
        entityType: 'product',
        entityId: product.id,
        metadata: {
          productName: product.name,
          supplierName: selectedAvailable.offer.supplier_name,
          stockCount: selectedAvailable.stockCount,
          costVnd: evaluation.nextCostVnd,
        },
        nowMs,
      });
      await sendStructuredAdminAlert(env, {
        icon: '✅',
        title: 'CÓ HÀNG TRỞ LẠI · ĐÃ MỞ BÁN',
        fields: [
          { label: 'Sản phẩm', value: product.name },
          { label: 'Nhà cung cấp', value: selectedAvailable.offer.supplier_name },
          { label: 'Tồn kho', value: stockLabel },
          { label: 'Giá vốn', value: formatVnd(evaluation.nextCostVnd) },
          { label: 'Giá bán', value: formatVnd(evaluation.nextPriceVnd) },
        ],
        action: 'Xem chi tiết',
        actionLabel: 'Quản trị → Sản phẩm',
        actionPath: '/admin/products',
      });
      await dispatchProductBroadcast(env, { kind: 'restock', productId: product.id, nowMs });
      return {
        updated: true,
        paused: false,
        restocked: true,
        checkedOffers: offerResults.length,
        availableOffers: availableResults.length,
        saleStatus: evaluation.nextSaleStatus,
      };
    }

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
        newCostVnd: selectedAvailable.costVnd,
      },
      nowMs,
    });
    await notifyPricingAutoPaused(
      env,
      product,
      selectedAvailable.offer.supplier_name,
      selectedAvailable.costVnd,
      effectiveMargin,
      evaluation,
    );
    return {
      updated: true,
      paused: true,
      restocked: false,
      checkedOffers: offerResults.length,
      availableOffers: availableResults.length,
      saleStatus: evaluation.nextSaleStatus,
    };
  }

  let updated = false;
  let paused = false;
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
    updated = true;

    if (evaluation.nextSaleStatus !== 'active') {
      paused = true;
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
          newCostVnd: selectedAvailable.costVnd,
        },
        nowMs,
      });
      await notifyPricingAutoPaused(
        env,
        product,
        selectedAvailable.offer.supplier_name,
        selectedAvailable.costVnd,
        effectiveMargin,
        evaluation,
      );
    }
  }

  return {
    updated,
    paused,
    restocked: false,
    checkedOffers: offerResults.length,
    availableOffers: availableResults.length,
    saleStatus: evaluation.nextSaleStatus,
  };
}

/**
 * Kiểm tra và đồng bộ tồn kho + giá vốn tất cả nguồn NCC liên kết của một sản phẩm cụ thể.
 */
export async function syncSupplierOffersForProduct(
  env: Env,
  productId: string,
  nowMs: number = Date.now(),
) {
  const db = env.DB;
  const [defaultMargin, usdVndRate, idrVndRate, product] = await Promise.all([
    getSetting<number>(db, 'pricing.default_margin_pct', 15),
    getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(db, 'pricing.idr_vnd_rate', 1.65),
    db
      .prepare(
        `SELECT p.id, p.name, p.fulfillment_mode, p.pricing_mode, p.margin_pct, p.cost_vnd, p.price_vnd,
                p.sale_status, p.pause_reason, c.default_margin_pct AS category_margin_pct,
                (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id AND s.status = 'available') AS stock_available,
                (SELECT COUNT(*) FROM product_offers o WHERE o.product_id = p.id) AS total_offers_count
         FROM products p
         JOIN categories c ON c.id = p.category_id
         WHERE p.id = ?1`,
      )
      .bind(productId)
      .first<SyncProductTarget>(),
  ]);

  if (!product) {
    return null;
  }

  return syncProductOffersInternal(
    env,
    product,
    new Map(),
    { defaultMargin, usdVndRate, idrVndRate },
    nowMs,
  );
}

/**
 * Đồng bộ giá vốn và tồn kho cho các sản phẩm đang đăng bán (và tạm hết hàng tự động); báo Telegram khi hết hàng, chuyển dự phòng hoặc biến động >30%.
 */
export async function syncActiveSupplierPrices(
  env: Env,
  nowMs: number = Date.now(),
): Promise<{
  checkedProducts: number;
  updatedProducts: number;
  pausedProducts: number;
  restockedProducts: number;
}> {
  const db = env.DB;
  const [defaultMargin, usdVndRate, idrVndRate, productsRes] = await Promise.all([
    getSetting<number>(db, 'pricing.default_margin_pct', 15),
    getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(db, 'pricing.idr_vnd_rate', 1.65),
    db
      .prepare(
        `SELECT p.id, p.name, p.fulfillment_mode, p.pricing_mode, p.margin_pct, p.cost_vnd, p.price_vnd,
                p.sale_status, p.pause_reason, c.default_margin_pct AS category_margin_pct,
                (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id AND s.status = 'available') AS stock_available,
                (SELECT COUNT(*) FROM product_offers o WHERE o.product_id = p.id) AS total_offers_count
         FROM products p
         JOIN categories c ON c.id = p.category_id
         WHERE p.sale_status IN ('active', 'out_of_stock')
           AND p.fulfillment_mode IN ('supplier', 'stock_then_supplier')`,
      )
      .all<SyncProductTarget>(),
  ]);

  const catalogCache = new Map<string, CachedSupplierCatalog>();
  let updatedProducts = 0;
  let pausedProducts = 0;
  let restockedProducts = 0;

  for (const product of productsRes.results) {
    const result = await syncProductOffersInternal(
      env,
      product,
      catalogCache,
      { defaultMargin, usdVndRate, idrVndRate },
      nowMs,
    );
    if (result.updated) updatedProducts += 1;
    if (result.paused) pausedProducts += 1;
    if (result.restocked) restockedProducts += 1;
  }

  return {
    checkedProducts: productsRes.results.length,
    updatedProducts,
    pausedProducts,
    restockedProducts,
  };
}

export interface SupplierBalanceSyncItem {
  supplierId: string;
  code: string;
  name: string;
  ok: boolean;
  unsupported: boolean;
  balanceVnd: number;
  balanceOriginal: number | null;
  balanceCurrency: string | null;
  lastSyncedAt: number | null;
  error: string | null;
}

export interface SupplierBalancesSyncSummary {
  totalSuppliers: number;
  syncedBalances: number;
  failedBalances: number;
  unsupportedBalances: number;
  usdVndRate: number;
  idrVndRate: number;
  syncedAt: number;
  results: SupplierBalanceSyncItem[];
}

interface BalanceSyncSupplierRow {
  id: string;
  code: string;
  name: string;
  adapter_key: string;
  base_url: string;
  api_key_encrypted: string | null;
  balance_vnd: number;
  balance_original: number | null;
  balance_currency: string | null;
  last_synced_at: number | null;
}

/** Đồng bộ số dư cho một nhà cung cấp và bảo toàn số dư cũ nếu gặp lỗi tạm thời. */
async function syncSupplierBalanceRow(
  env: Env,
  sup: BalanceSyncSupplierRow,
  rates: { usdVndRate: number; idrVndRate: number },
  nowMs: number,
  timeoutMs: number,
): Promise<{ adapterMissing?: boolean; item: SupplierBalanceSyncItem }> {
  const adapter = getSupplierAdapter(sup.adapter_key);
  if (!adapter) {
    const error = `Adapter ${sup.adapter_key} not registered`;
    await env.DB.prepare('UPDATE suppliers SET balance_error = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(error.slice(0, 240), nowMs, sup.id)
      .run();
    return {
      adapterMissing: true,
      item: {
        supplierId: sup.id,
        code: sup.code,
        name: sup.name,
        ok: false,
        unsupported: false,
        balanceVnd: Number(sup.balance_vnd ?? 0),
        balanceOriginal:
          sup.balance_original === null || sup.balance_original === undefined
            ? null
            : Number(sup.balance_original),
        balanceCurrency: sup.balance_currency ?? null,
        lastSyncedAt: sup.last_synced_at ?? null,
        error,
      },
    };
  }

  if (adapter.supportsBalance === false) {
    await env.DB.prepare(
      `UPDATE suppliers
       SET balance_original = NULL, balance_currency = NULL, balance_error = NULL,
           last_synced_at = ?1, updated_at = ?1
       WHERE id = ?2`,
    )
      .bind(nowMs, sup.id)
      .run();
    return {
      item: {
        supplierId: sup.id,
        code: sup.code,
        name: sup.name,
        ok: true,
        unsupported: true,
        balanceVnd: 0,
        balanceOriginal: null,
        balanceCurrency: null,
        lastSyncedAt: nowMs,
        error: null,
      },
    };
  }

  if (!sup.base_url.trim()) {
    const error = 'Missing supplier base URL';
    await env.DB.prepare('UPDATE suppliers SET balance_error = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(error, nowMs, sup.id)
      .run();
    return {
      item: {
        supplierId: sup.id,
        code: sup.code,
        name: sup.name,
        ok: false,
        unsupported: false,
        balanceVnd: Number(sup.balance_vnd ?? 0),
        balanceOriginal:
          sup.balance_original === null || sup.balance_original === undefined
            ? null
            : Number(sup.balance_original),
        balanceCurrency: sup.balance_currency ?? null,
        lastSyncedAt: sup.last_synced_at ?? null,
        error,
      },
    };
  }

  let bal;
  try {
    const apiKey = sup.api_key_encrypted
      ? await decryptSecret(sup.api_key_encrypted, env.DELIVERY_KEY)
      : '';
    bal = await adapter.getBalance({
      baseUrl: sup.base_url,
      apiKey,
      usdVndRate: rates.usdVndRate,
      idrVndRate: rates.idrVndRate,
      timeoutMs,
    });
  } catch (err) {
    bal = {
      ok: false,
      balanceVnd: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (
    bal.ok &&
    (bal.unsupported || !Number.isFinite(bal.balanceVnd) || bal.balanceVnd >= Number.MAX_SAFE_INTEGER)
  ) {
    await env.DB.prepare(
      `UPDATE suppliers
       SET balance_original = NULL, balance_currency = NULL, balance_error = NULL,
           last_synced_at = ?1, updated_at = ?1
       WHERE id = ?2`,
    )
      .bind(nowMs, sup.id)
      .run();
    return {
      item: {
        supplierId: sup.id,
        code: sup.code,
        name: sup.name,
        ok: true,
        unsupported: true,
        balanceVnd: 0,
        balanceOriginal: null,
        balanceCurrency: null,
        lastSyncedAt: nowMs,
        error: null,
      },
    };
  }

  if (bal.ok) {
    const balanceVnd = Math.max(0, Math.round(bal.balanceVnd));
    const balanceOriginal =
      bal.originalBalance === undefined ? null : bal.originalBalance;
    const balanceCurrency = bal.currency ?? null;
    await env.DB.prepare(
      `UPDATE suppliers
       SET balance_vnd = ?1, balance_original = ?2, balance_currency = ?3,
           balance_error = NULL, last_synced_at = ?4, updated_at = ?4
       WHERE id = ?5`,
    )
      .bind(balanceVnd, balanceOriginal, balanceCurrency, nowMs, sup.id)
      .run();
    return {
      item: {
        supplierId: sup.id,
        code: sup.code,
        name: sup.name,
        ok: true,
        unsupported: false,
        balanceVnd,
        balanceOriginal,
        balanceCurrency,
        lastSyncedAt: nowMs,
        error: null,
      },
    };
  }

  const error = (bal.error ?? 'Unable to sync supplier balance').slice(0, 240);
  await env.DB.prepare('UPDATE suppliers SET balance_error = ?1, updated_at = ?2 WHERE id = ?3')
    .bind(error, nowMs, sup.id)
    .run();
  return {
    item: {
      supplierId: sup.id,
      code: sup.code,
      name: sup.name,
      ok: false,
      unsupported: false,
      balanceVnd: Number(sup.balance_vnd ?? 0),
      balanceOriginal:
        sup.balance_original === null || sup.balance_original === undefined
          ? null
          : Number(sup.balance_original),
      balanceCurrency: sup.balance_currency ?? null,
      lastSyncedAt: sup.last_synced_at ?? null,
      error,
    },
  };
}

/** Đồng bộ số dư trực tiếp từ API của một nhà cung cấp cụ thể. */
export async function syncSupplierBalance(
  env: Env,
  supplierId: string,
  nowMs: number = Date.now(),
  timeoutMs = 10_000,
): Promise<{ adapterMissing?: boolean; item: SupplierBalanceSyncItem } | null> {
  const [usdVndRate, idrVndRate, sup] = await Promise.all([
    getSetting<number>(env.DB, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(env.DB, 'pricing.idr_vnd_rate', 1.65),
    env.DB.prepare(
      `SELECT id, code, name, adapter_key, base_url, api_key_encrypted,
              balance_vnd, balance_original, balance_currency, last_synced_at
       FROM suppliers
       WHERE id = ?1`,
    )
      .bind(supplierId)
      .first<BalanceSyncSupplierRow>(),
  ]);

  if (!sup) {
    return null;
  }

  return syncSupplierBalanceRow(env, sup, { usdVndRate, idrVndRate }, nowMs, timeoutMs);
}

/** Đồng bộ song song số dư ví cho toàn bộ nhà cung cấp đang hoạt động. */
export async function syncActiveSupplierBalances(
  env: Env,
  nowMs: number = Date.now(),
  options: { timeoutMs?: number } = {},
): Promise<SupplierBalancesSyncSummary> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const [usdVndRate, idrVndRate, suppliersRes] = await Promise.all([
    getSetting<number>(env.DB, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(env.DB, 'pricing.idr_vnd_rate', 1.65),
    env.DB.prepare(
      `SELECT id, code, name, adapter_key, base_url, api_key_encrypted,
              balance_vnd, balance_original, balance_currency, last_synced_at
       FROM suppliers
       WHERE is_active = 1
       ORDER BY sort_order ASC, name ASC`,
    ).all<BalanceSyncSupplierRow>(),
  ]);

  const rows = suppliersRes.results;
  const settled = await Promise.allSettled(
    rows.map((sup) =>
      syncSupplierBalanceRow(env, sup, { usdVndRate, idrVndRate }, nowMs, timeoutMs),
    ),
  );

  const results: SupplierBalanceSyncItem[] = [];
  let syncedBalances = 0;
  let failedBalances = 0;
  let unsupportedBalances = 0;

  settled.forEach((entry, idx) => {
    const sup = rows[idx];
    if (entry.status === 'fulfilled') {
      const item = entry.value.item;
      results.push(item);
      if (item.unsupported) {
        unsupportedBalances += 1;
      } else if (item.ok) {
        syncedBalances += 1;
      } else {
        failedBalances += 1;
      }
    } else {
      failedBalances += 1;
      results.push({
        supplierId: sup.id,
        code: sup.code,
        name: sup.name,
        ok: false,
        unsupported: false,
        balanceVnd: Number(sup.balance_vnd ?? 0),
        balanceOriginal:
          sup.balance_original === null || sup.balance_original === undefined
            ? null
            : Number(sup.balance_original),
        balanceCurrency: sup.balance_currency ?? null,
        lastSyncedAt: sup.last_synced_at ?? null,
        error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason),
      });
    }
  });

  return {
    totalSuppliers: rows.length,
    syncedBalances,
    failedBalances,
    unsupportedBalances,
    usdVndRate,
    idrVndRate,
    syncedAt: nowMs,
    results,
  };
}
