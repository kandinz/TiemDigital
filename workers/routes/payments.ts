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

/** Chọn Content-Type ảnh hợp lệ từ phản hồi VietQR để chặn dữ liệu HTML hoặc định dạng lạ. */
function resolveAllowedQrContentType(rawContentType: string | null): string | null {
  const mime = (rawContentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'image/svg+xml') return 'image/svg+xml; charset=utf-8';
  if (mime === 'image/png') return 'image/png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'image/jpeg';
  if (mime === 'image/webp') return 'image/webp';
  return null;
}

paymentRoutes.get('/intents/:id/qr', requireAuth, async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  const intent = await c.env.DB.prepare(
    'SELECT id, user_id, bank_code, account_number, payable_vnd FROM payment_intents WHERE id = ?1',
  )
    .bind(id)
    .first<Pick<PaymentIntentRow, 'id' | 'user_id' | 'bank_code' | 'account_number' | 'payable_vnd'>>();
  if (!intent) {
    return c.json({ error: 'Payment intent not found' }, 404);
  }
  if (intent.user_id !== user.id && user.role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const qrUrl = buildVietQrUrl({
    bankCode: intent.bank_code,
    accountNumber: intent.account_number,
    payableVnd: intent.payable_vnd,
  });

  let upstream: Response;
  try {
    upstream = await fetch(qrUrl, { redirect: 'follow' });
  } catch {
    return c.json({ error: 'Failed to load VietQR image' }, 502);
  }
  if (!upstream.ok) {
    return c.json({ error: 'Failed to load VietQR image' }, 502);
  }
  const contentType = resolveAllowedQrContentType(upstream.headers.get('content-type'));
  if (!contentType) {
    return c.json({ error: 'Invalid VietQR image response' }, 502);
  }
  const body = await upstream.arrayBuffer();
  if (body.byteLength === 0) {
    return c.json({ error: 'Empty VietQR image response' }, 502);
  }

  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  };
  if (contentType.startsWith('image/svg+xml')) {
    headers['Content-Security-Policy'] =
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'";
  }
  return new Response(body, { status: 200, headers });
});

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
