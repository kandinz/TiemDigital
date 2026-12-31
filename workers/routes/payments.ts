import { Hono } from 'hono';
import type { AppEnv } from '../types.ts';
import { requireAuth } from '../lib/auth.ts';
import { readHubPayment } from '../lib/hub.ts';
import { ensurePaidOrderFulfilledAndCheckReadiness } from '../services/orders.ts';
import {
  buildVietQrUrl,
  expireOverduePaymentIntentById,
  type PaymentIntentRow,
} from '../services/payments.ts';

/** Ngân hàng có thể báo tiền trễ chừng này sau khi phiếu hết hạn. */
const LATE_NOTICE_MS = 60 * 60 * 1000;

export const paymentRoutes = new Hono<AppEnv>();

paymentRoutes.get('/intents/:id', requireAuth, async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  const intent = await c.env.DB.prepare('SELECT * FROM payment_intents WHERE id = ?1')
    .bind(id)
    .first<PaymentIntentRow>();
  if (!intent) {
    return c.json({ error: 'Payment intent not found' }, 404);
  }
  if (intent.user_id !== user.id && user.role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const nowMs = Date.now();
  const effectiveStatus = await expireOverduePaymentIntentById(c.env.DB, intent, nowMs);
  if (intent.status !== 'matched' && nowMs < intent.expires_at + LATE_NOTICE_MS) {
    // Hỏi trung tâm để nó xem ngân hàng đã báo tiền chưa; có tiền thì tin báo về theo đường riêng.
    c.executionCtx.waitUntil(readHubPayment(c.env, intent.id).catch(() => undefined));
  }
  const readiness =
    intent.status === 'matched' && intent.kind === 'order' && intent.order_id
      ? await ensurePaidOrderFulfilledAndCheckReadiness(c.env, intent.order_id, nowMs)
      : null;
  return c.json({
    paymentIntent: {
      id: intent.id,
      kind: intent.kind,
      orderId: intent.order_id,
      status: effectiveStatus,
      orderStatus: readiness?.orderStatus ?? null,
      fulfillmentReady: readiness?.fulfillmentReady ?? true,
      originalVnd: intent.original_vnd,
      discountVnd: intent.discount_vnd,
      payableVnd: intent.payable_vnd,
      bankCode: intent.bank_code,
      accountNumber: intent.account_number,
      accountName: intent.account_name,
      qrUrl: buildVietQrUrl({
        bankCode: intent.bank_code,
        accountNumber: intent.account_number,
        payableVnd: intent.payable_vnd,
      }),
      expiresAt: intent.expires_at,
      createdAt: intent.created_at,
    },
  });
});
