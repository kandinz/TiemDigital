import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types.ts';
import { requireAuth } from '../lib/auth.ts';
import { getSetting } from '../lib/settings.ts';
import { fulfillOrder } from '../services/orders.ts';
import { processIncomingBankEmail, type PaymentIntentRow } from '../services/payments.ts';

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
  return c.json({
    paymentIntent: {
      id: intent.id,
      kind: intent.kind,
      orderId: intent.order_id,
      status: intent.status,
      originalVnd: intent.original_vnd,
      discountVnd: intent.discount_vnd,
      payableVnd: intent.payable_vnd,
      bankCode: intent.bank_code,
      accountNumber: intent.account_number,
      accountName: intent.account_name,
      qrUrl: intent.qr_url,
      expiresAt: intent.expires_at,
      createdAt: intent.created_at,
    },
  });
});

const sepayWebhookSchema = z.object({
  id: z.union([z.string(), z.number()]),
  gateway: z.string().optional(),
  transactionDate: z.string().optional(),
  accountNumber: z.string().optional(),
  transferType: z.enum(['in', 'out']),
  transferAmount: z.number().int().positive(),
  content: z.string().optional(),
});

paymentRoutes.post('/sepay/webhook', async (c) => {
  const enabled = await getSetting<boolean>(c.env.DB, 'payment.sepay_fallback_enabled', false);
  if (!enabled) {
    return c.json({ error: 'SePay fallback is disabled' }, 403);
  }
  const secret = c.env.SEPAY_WEBHOOK_SECRET;
  const authHeader = c.req.header('Authorization') ?? '';
  if (!secret || authHeader !== `Apikey ${secret}`) {
    return c.json({ error: 'Unauthorized webhook' }, 401);
  }

  const raw = await c.req.json();
  const parsed = sepayWebhookSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid SePay payload' }, 400);
  }
  if (parsed.data.transferType !== 'in') {
    return c.json({ ignored: true });
  }

  const timestampMs = parsed.data.transactionDate
    ? Date.parse(parsed.data.transactionDate) || Date.now()
    : Date.now();

  const result = await processIncomingBankEmail(
    c.env,
    {
      source: 'sepay',
      externalMessageId: `sepay_${parsed.data.id}`,
      senderAddress: 'webhook@sepay.vn',
      authHeaderVerified: true,
      accountNumberMasked: parsed.data.accountNumber ?? '',
      accountName: '',
      amountVnd: parsed.data.transferAmount,
      bankTimestampMs: timestampMs,
      subject: parsed.data.gateway ?? 'SePay Transfer',
      rawExcerpt: parsed.data.content ?? '',
    },
    {
      onOrderPaid: async (orderId) => {
        await fulfillOrder(c.env, orderId);
      },
    },
  );

  return c.json({ ok: true, result });
});
