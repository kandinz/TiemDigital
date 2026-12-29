import { Hono } from 'hono';
import type { AppEnv } from '../../types.ts';

export const adminPaymentRoutes = new Hono<AppEnv>();

/** Các khoản tiền trung tâm đã báo về web này, mới nhất trước. */
adminPaymentRoutes.get('/inbox', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT b.id, b.amount_vnd, b.bank_timestamp_ms, b.match_status, p.kind, o.id AS order_id, o.order_code,
            (SELECT u.username FROM user u WHERE u.id = COALESCE(
              p.user_id,
              (SELECT l.user_id FROM wallet_ledger l WHERE l.reference_type = 'bank_inbox' AND l.reference_id = b.id LIMIT 1)
            )) AS username
     FROM bank_inbox b
     LEFT JOIN payment_intents p ON p.id = b.matched_intent_id
     LEFT JOIN orders o ON o.id = p.order_id
     ORDER BY b.received_at DESC, b.rowid DESC
     LIMIT 100`,
  ).all();
  return c.json({
    events: rows.results.map((r) => ({
      id: r.id,
      amountVnd: r.amount_vnd,
      bankTimestampMs: r.bank_timestamp_ms,
      assignedByAdmin: r.match_status === 'manually_assigned',
      username: r.username,
      orderId: r.order_id,
      orderCode: r.order_code,
    })),
  });
});
