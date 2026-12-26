import { Hono } from 'hono';
import type { AppEnv } from '../../types.ts';

export const adminDashboardRoutes = new Hono<AppEnv>();

adminDashboardRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const [sales, tickets, pausedProducts, unmatchedInbox, latestRecon] = await Promise.all([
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
        `SELECT COUNT(*) AS cnt FROM bank_inbox WHERE match_status IN ('unmatched', 'late_matched_ticket')`,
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
  ]);

  const warrantyCostRow = await db
    .prepare(
      `SELECT COALESCE(SUM(resolution_credit_vnd), 0) AS credit_vnd,
              COALESCE(SUM(supplier_recovered_vnd), 0) AS recovered_vnd
       FROM tickets
       WHERE category = 'warranty_claim'`,
    )
    .first<{ credit_vnd: number; recovered_vnd: number }>();

  const revenueVnd = sales?.revenue_vnd ?? 0;
  const costVnd = sales?.cost_vnd ?? 0;
  const netWarrantyCostVnd = Math.max(
    0,
    (warrantyCostRow?.credit_vnd ?? 0) - (warrantyCostRow?.recovered_vnd ?? 0),
  );
  const netProfitVnd = revenueVnd - costVnd - netWarrantyCostVnd;

  const openTicketsByCategory: Record<string, number> = {};
  let openTicketsTotal = 0;
  for (const row of tickets.results) {
    openTicketsByCategory[row.category] = row.cnt;
    openTicketsTotal += row.cnt;
  }

  return c.json({
    metrics: {
      paidOrders: sales?.paid_orders ?? 0,
      revenueVnd,
      costVnd,
      netWarrantyCostVnd,
      netProfitVnd,
      openTicketsTotal,
      openTicketsByCategory,
      pausedProducts: pausedProducts?.cnt ?? 0,
      unmatchedBankEvents: unmatchedInbox?.cnt ?? 0,
    },
    latestReconciliation: latestRecon
      ? {
          severity: latestRecon.severity,
          metadata: JSON.parse(latestRecon.metadata_json),
          checkedAt: latestRecon.created_at,
        }
      : null,
  });
});
