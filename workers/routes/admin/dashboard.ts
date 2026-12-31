import { Hono } from 'hono';
import type { AppEnv } from '../../types.ts';
import { expireOverduePaymentIntents } from '../../services/payments.ts';
import { listRegisteredAdapters } from '../../suppliers/registry.ts';

export const adminDashboardRoutes = new Hono<AppEnv>();

type PeriodKey = 'day' | 'week' | 'month' | 'all';

const DAY_MS = 24 * 60 * 60 * 1000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

interface PeriodRange {
  period: PeriodKey;
  startAt: number;
  prevStartAt: number;
  prevEndAt: number;
}

interface PeriodStats {
  paidOrders: number;
  revenueVnd: number;
  costVnd: number;
  netProfitVnd: number;
  newUsers: number;
  walletTopupsVnd: number;
  ticketsOpened: number;
}

function resolvePeriodRange(raw: string | undefined, nowMs: number): PeriodRange {
  const vnNow = new Date(nowMs + VN_OFFSET_MS);
  const startOfTodayVn =
    Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()) - VN_OFFSET_MS;

  if (raw === 'day') {
    return {
      period: 'day',
      startAt: startOfTodayVn,
      prevStartAt: startOfTodayVn - DAY_MS,
      prevEndAt: startOfTodayVn,
    };
  }
  if (raw === 'month') {
    const startAt = startOfTodayVn - 29 * DAY_MS;
    return {
      period: 'month',
      startAt,
      prevStartAt: startAt - 30 * DAY_MS,
      prevEndAt: startAt,
    };
  }
  if (raw === 'all') {
    return {
      period: 'all',
      startAt: 0,
      prevStartAt: 0,
      prevEndAt: 0,
    };
  }
  const startAt = startOfTodayVn - 6 * DAY_MS;
  return {
    period: 'week',
    startAt,
    prevStartAt: startAt - 7 * DAY_MS,
    prevEndAt: startAt,
  };
}

async function queryPeriodStats(
  db: D1Database,
  startAt: number,
  endAt: number,
): Promise<PeriodStats> {
  if (startAt === 0 && endAt === 0) {
    return {
      paidOrders: 0,
      revenueVnd: 0,
      costVnd: 0,
      netProfitVnd: 0,
      newUsers: 0,
      walletTopupsVnd: 0,
      ticketsOpened: 0,
    };
  }
  const [sales, users, topups, tickets] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS paid_orders,
                COALESCE(SUM(total_vnd), 0) AS revenue_vnd,
                COALESCE(SUM(cost_total_vnd), 0) AS cost_vnd
         FROM orders
         WHERE payment_status = 'paid'
           AND COALESCE(paid_at, created_at) >= ?1
           AND COALESCE(paid_at, created_at) < ?2`,
      )
      .bind(startAt, endAt)
      .first<{ paid_orders: number; revenue_vnd: number; cost_vnd: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM user WHERE createdAt >= ?1 AND createdAt < ?2`,
      )
      .bind(startAt, endAt)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_vnd), 0) AS total_vnd
         FROM wallet_ledger
         WHERE entry_type IN ('topup', 'topup_promo')
           AND created_at >= ?1
           AND created_at < ?2`,
      )
      .bind(startAt, endAt)
      .first<{ total_vnd: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM tickets WHERE created_at >= ?1 AND created_at < ?2`,
      )
      .bind(startAt, endAt)
      .first<{ cnt: number }>(),
  ]);

  const revenueVnd = Number(sales?.revenue_vnd ?? 0);
  const costVnd = Number(sales?.cost_vnd ?? 0);
  return {
    paidOrders: Number(sales?.paid_orders ?? 0),
    revenueVnd,
    costVnd,
    netProfitVnd: revenueVnd - costVnd,
    newUsers: Number(users?.cnt ?? 0),
    walletTopupsVnd: Number(topups?.total_vnd ?? 0),
    ticketsOpened: Number(tickets?.cnt ?? 0),
  };
}

adminDashboardRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const nowMs = Date.now();
  await expireOverduePaymentIntents(db, nowMs);
  const range = resolvePeriodRange(c.req.query('period'), nowMs);

  const vnNow = new Date(nowMs + VN_OFFSET_MS);
  const todayStartMs =
    Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()) - VN_OFFSET_MS;
  const seriesStartMs = todayStartMs - 13 * DAY_MS;

  const unsupportedKeys = listRegisteredAdapters()
    .filter((a) => !a.supportsBalance)
    .map((a) => a.adapterKey);
  const supportedBalanceExpr =
    unsupportedKeys.length > 0
      ? `adapter_key NOT IN (${unsupportedKeys.map((_, idx) => `?${idx + 1}`).join(', ')})`
      : '1 = 1';
  const supplierStatsStmt = db.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN api_key_encrypted IS NOT NULL THEN 1 ELSE 0 END) AS configured,
            SUM(CASE WHEN is_active = 1 AND api_key_encrypted IS NULL THEN 1 ELSE 0 END) AS missing_key,
            COALESCE(SUM(CASE WHEN is_active = 1 AND last_synced_at IS NOT NULL AND ${supportedBalanceExpr} THEN balance_vnd ELSE 0 END), 0) AS total_balance,
            SUM(CASE WHEN is_active = 1 AND api_key_encrypted IS NOT NULL AND last_synced_at IS NOT NULL AND ${supportedBalanceExpr} AND balance_vnd < low_balance_threshold_vnd THEN 1 ELSE 0 END) AS low_balance
     FROM suppliers`,
  );
  const supplierStatsQuery =
    unsupportedKeys.length > 0 ? supplierStatsStmt.bind(...unsupportedKeys) : supplierStatsStmt;

  const [
    sales,
    tickets,
    pausedProducts,
    latestRecon,
    warrantyCostRow,
    current,
    previous,
    userStats,
    walletHeld,
    productStats,
    lowStockRow,
    supplierStats,
    pendingOrdersRow,
    uncertainPurchasesRow,
    urgentTicketsRow,
    seriesOrders,
    topProductsRes,
    recentOrdersRes,
    recentTicketsRes,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS paid_orders,
                COALESCE(SUM(total_vnd), 0) AS revenue_vnd,
                COALESCE(SUM(cost_total_vnd), 0) AS cost_vnd
         FROM orders
         WHERE payment_status = 'paid'`,
      )
      .first<{ paid_orders: number; revenue_vnd: number; cost_vnd: number }>(),
    db
      .prepare(
        `SELECT category, COUNT(*) AS cnt
         FROM tickets
         WHERE status IN ('open', 'in_progress')
         GROUP BY category`,
      )
      .all<{ category: string; cnt: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM products WHERE sale_status IN ('paused_price_anomaly', 'paused_loss_risk')`,
      )
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT severity, metadata_json, created_at
         FROM audit_logs
         WHERE action = 'wallet_reconciliation'
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .first<{ severity: string; metadata_json: string; created_at: number }>(),
    db
      .prepare(
        `SELECT COALESCE(SUM(resolution_credit_vnd), 0) AS credit_vnd,
                COALESCE(SUM(supplier_recovered_vnd), 0) AS recovered_vnd
         FROM tickets
         WHERE category = 'warranty_claim'`,
      )
      .first<{ credit_vnd: number; recovered_vnd: number }>(),
    queryPeriodStats(db, range.startAt, nowMs + 1),
    queryPeriodStats(db, range.prevStartAt, range.prevEndAt),
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'banned' THEN 1 ELSE 0 END) AS banned
         FROM user`,
      )
      .first<{ total: number; banned: number }>(),
    db
      .prepare('SELECT COALESCE(SUM(balance_vnd), 0) AS total_vnd FROM wallets')
      .first<{ total_vnd: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN sale_status = 'active' THEN 1 ELSE 0 END) AS active
         FROM products`,
      )
      .first<{ total: number; active: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM (
           SELECT p.id, p.low_stock_threshold,
                  COUNT(s.id) AS avail
           FROM products p
           LEFT JOIN stock_items s ON s.product_id = p.id AND s.status = 'available'
           WHERE p.fulfillment_mode IN ('stock', 'stock_then_supplier')
             AND p.sale_status = 'active'
           GROUP BY p.id, p.low_stock_threshold
           HAVING avail <= p.low_stock_threshold
         )`,
      )
      .first<{ cnt: number }>(),
    supplierStatsQuery.first<{
      total: number;
      active: number;
      configured: number;
      missing_key: number;
      total_balance: number;
      low_balance: number;
    }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM orders WHERE payment_status = 'paid' AND status IN ('preparing', 'partial')`,
      )
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM supplier_purchases WHERE status IN ('uncertain', 'escalated_ticket')`,
      )
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM tickets WHERE status IN ('open', 'in_progress') AND priority IN ('urgent', 'high')`,
      )
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT COALESCE(paid_at, created_at) AS ts, total_vnd, cost_total_vnd
         FROM orders
         WHERE payment_status = 'paid'
           AND COALESCE(paid_at, created_at) >= ?1`,
      )
      .bind(seriesStartMs)
      .all<{ ts: number; total_vnd: number; cost_total_vnd: number }>(),
    db
      .prepare(
        `SELECT oi.product_id, oi.product_name,
                SUM(oi.quantity) AS units_sold,
                SUM(oi.quantity * oi.unit_price_vnd) AS revenue_vnd
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE o.payment_status = 'paid'
         GROUP BY oi.product_id, oi.product_name
         ORDER BY revenue_vnd DESC
         LIMIT 5`,
      )
      .all<{ product_id: string; product_name: string; units_sold: number; revenue_vnd: number }>(),
    db
      .prepare(
        `SELECT o.id, o.order_code, u.username AS user_username, o.status, o.payment_status,
                o.total_vnd, o.cost_total_vnd, o.created_at
         FROM orders o
         JOIN user u ON u.id = o.user_id
         ORDER BY o.created_at DESC
         LIMIT 8`,
      )
      .all(),
    db
      .prepare(
        `SELECT t.id, t.ticket_code, t.category, t.priority, t.subject, u.username AS user_username, t.created_at
         FROM tickets t
         LEFT JOIN user u ON u.id = t.user_id
         WHERE t.status IN ('open', 'in_progress')
         ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                  t.created_at DESC
         LIMIT 6`,
      )
      .all(),
  ]);

  const revenueVnd = Number(sales?.revenue_vnd ?? 0);
  const costVnd = Number(sales?.cost_vnd ?? 0);
  const netWarrantyCostVnd = Math.max(
    0,
    Number(warrantyCostRow?.credit_vnd ?? 0) - Number(warrantyCostRow?.recovered_vnd ?? 0),
  );
  const netProfitVnd = revenueVnd - costVnd - netWarrantyCostVnd;

  const openTicketsByCategory: Record<string, number> = {};
  let openTicketsTotal = 0;
  for (const row of tickets.results) {
    openTicketsByCategory[row.category] = Number(row.cnt);
    openTicketsTotal += Number(row.cnt);
  }

  const buckets = Array.from({ length: 14 }, (_, idx) => {
    const dayStartMs = seriesStartMs + idx * DAY_MS;
    const d = new Date(dayStartMs + VN_OFFSET_MS);
    const label = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    return { dayStartMs, label, orders: 0, revenueVnd: 0, profitVnd: 0 };
  });
  for (const row of seriesOrders.results) {
    const idx = Math.floor((Number(row.ts) - seriesStartMs) / DAY_MS);
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].orders += 1;
      buckets[idx].revenueVnd += Number(row.total_vnd ?? 0);
      buckets[idx].profitVnd += Number(row.total_vnd ?? 0) - Number(row.cost_total_vnd ?? 0);
    }
  }

  const alerts: Array<{ level: 'critical' | 'warning'; title: string; detail: string; href: string }> = [];
  const uncertainCount = Number(uncertainPurchasesRow?.cnt ?? 0);
  const urgentTicketCount = Number(urgentTicketsRow?.cnt ?? 0);
  const pausedCount = Number(pausedProducts?.cnt ?? 0);
  const lowStockCount = Number(lowStockRow?.cnt ?? 0);
  const lowBalanceCount = Number(supplierStats?.low_balance ?? 0);
  const missingKeyCount = Number(supplierStats?.missing_key ?? 0);

  if (latestRecon && latestRecon.severity === 'critical') {
    alerts.push({
      level: 'critical',
      title: 'Đối soát sổ cái ví phát hiện sai lệch',
      detail: 'Cần kiểm tra ngay bảng đối soát ví và nhật ký giao dịch bất biến.',
      href: '/admin/finance',
    });
  }
  if (uncertainCount > 0) {
    alerts.push({
      level: 'critical',
      title: `${uncertainCount} giao dịch NCC cần xác minh`,
      detail: 'Có lần mua gặp lỗi kết nối hoặc đã leo thang ticket; không tự mua lại tránh trùng đơn.',
      href: '/admin/supplier-purchases',
    });
  }
  if (urgentTicketCount > 0) {
    alerts.push({
      level: 'critical',
      title: `${urgentTicketCount} ticket ưu tiên cao/khẩn cấp`,
      detail: 'Khách hàng hoặc hệ thống đang chờ admin kiểm tra và xử lý.',
      href: '/admin/tickets',
    });
  }
  if (pausedCount > 0) {
    alerts.push({
      level: 'warning',
      title: `${pausedCount} sản phẩm đang tạm ngừng bán`,
      detail: 'Giá vốn biến động bất thường >30% hoặc có nguy cơ bán lỗ.',
      href: '/admin/products',
    });
  }
  if (lowStockCount > 0) {
    alerts.push({
      level: 'warning',
      title: `${lowStockCount} sản phẩm chạm ngưỡng tồn kho thấp`,
      detail: 'Nên nhập thêm tài khoản/key vào kho để duy trì giao hàng tức thì.',
      href: '/admin/stock',
    });
  }
  if (lowBalanceCount > 0) {
    alerts.push({
      level: 'warning',
      title: `${lowBalanceCount} nhà cung cấp sắp hết số dư ví`,
      detail: 'Số dư dưới ngưỡng cảnh báo, hãy nạp thêm hoặc kiểm tra đồng bộ.',
      href: '/admin/suppliers',
    });
  }
  if (missingKeyCount > 0) {
    alerts.push({
      level: 'warning',
      title: `${missingKeyCount} nhà cung cấp đang bật chưa gắn API key`,
      detail: 'Nhập khóa API đã mã hóa để bật đồng bộ giá và mua tự động.',
      href: '/admin/suppliers',
    });
  }

  return c.json({
    checkedAt: nowMs,
    period: range.period,
    periodStartAt: range.startAt,
    metrics: {
      paidOrders: Number(sales?.paid_orders ?? 0),
      revenueVnd,
      costVnd,
      netWarrantyCostVnd,
      netProfitVnd,
      openTicketsTotal,
      openTicketsByCategory,
      pausedProducts: pausedCount,
    },
    current,
    previous,
    summary: {
      totalUsers: Number(userStats?.total ?? 0),
      bannedUsers: Number(userStats?.banned ?? 0),
      totalWalletHeldVnd: Number(walletHeld?.total_vnd ?? 0),
      totalProducts: Number(productStats?.total ?? 0),
      activeProducts: Number(productStats?.active ?? 0),
      lowStockProducts: lowStockCount,
      totalSuppliers: Number(supplierStats?.total ?? 0),
      activeSuppliers: Number(supplierStats?.active ?? 0),
      configuredSuppliers: Number(supplierStats?.configured ?? 0),
      totalSupplierBalanceVnd: Number(supplierStats?.total_balance ?? 0),
      lowBalanceSuppliers: lowBalanceCount,
      pendingOrders: Number(pendingOrdersRow?.cnt ?? 0),
      uncertainPurchases: uncertainCount,
    },
    dailySeries: buckets,
    alerts,
    topProducts: topProductsRes.results.map((p) => ({
      productId: p.product_id,
      productName: p.product_name,
      unitsSold: Number(p.units_sold ?? 0),
      revenueVnd: Number(p.revenue_vnd ?? 0),
    })),
    recentOrders: recentOrdersRes.results.map((o) => ({
      id: o.id,
      orderCode: o.order_code,
      userUsername: o.user_username,
      status: o.status,
      paymentStatus: o.payment_status,
      totalVnd: Number(o.total_vnd ?? 0),
      profitVnd: Number(o.total_vnd ?? 0) - Number(o.cost_total_vnd ?? 0),
      createdAt: o.created_at,
    })),
    recentTickets: recentTicketsRes.results.map((t) => ({
      id: t.id,
      ticketCode: t.ticket_code,
      category: t.category,
      priority: t.priority,
      subject: t.subject,
      userUsername: t.user_username,
      createdAt: t.created_at,
    })),
    latestReconciliation: latestRecon
      ? {
          severity: latestRecon.severity,
          metadata: JSON.parse(latestRecon.metadata_json),
          checkedAt: latestRecon.created_at,
        }
      : null,
  });
});
