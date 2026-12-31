import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types.ts';
import { requireAuth } from '../lib/auth.ts';
import {
  claimAndFulfillPaidOrder,
  createOrder,
  toCustomerOrderDetail,
  type OrderRow,
} from '../services/orders.ts';
import { expireOverdueOrderById, expireOverdueOrdersForUser } from '../services/payments.ts';

export const orderRoutes = new Hono<AppEnv>();

orderRoutes.use('*', requireAuth);

const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        variantId: z.string().min(1).max(80).optional(),
        quantity: z.number().int().min(1).max(50),
        customerInputValue: z.string().max(300).optional(),
      }),
    )
    .min(1)
    .max(20),
  paymentMethod: z.enum(['wallet', 'bank_qr']),
  idempotencyKey: z.string().min(8).max(120),
  customerNote: z.string().max(500).optional(),
});

orderRoutes.post('/', async (c) => {
  const user = c.get('user')!;
  const raw = await c.req.json();
  const parsed = createOrderSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid order request', issues: parsed.error.issues }, 400);
  }

  const result = await createOrder(c.env, {
    userId: user.id,
    items: parsed.data.items,
    paymentMethod: parsed.data.paymentMethod,
    idempotencyKey: parsed.data.idempotencyKey,
    customerNote: parsed.data.customerNote,
  });

  if (!result.ok || !result.order) {
    return c.json({ error: result.error ?? 'Order creation failed' }, result.statusCode ?? 400);
  }

  const detail = await toCustomerOrderDetail(c.env, result.order);
  return c.json({ order: detail, replayed: Boolean(result.replayed) }, result.replayed ? 200 : 201);
});

orderRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  await expireOverdueOrdersForUser(c.env.DB, user.id);
  const rows = await c.env.DB.prepare(
    `SELECT id, order_code, status, payment_method, payment_status,
            total_vnd, paid_at, delivered_at, created_at
     FROM orders
     WHERE user_id = ?1
     ORDER BY created_at DESC
     LIMIT 100`,
  )
    .bind(user.id)
    .all();

  return c.json({
    orders: rows.results.map((row) => ({
      id: row.id,
      orderCode: row.order_code,
      status: row.status,
      paymentMethod: row.payment_method,
      paymentStatus: row.payment_status,
      totalVnd: row.total_vnd,
      paidAt: row.paid_at,
      deliveredAt: row.delivered_at,
      createdAt: row.created_at,
    })),
  });
});

orderRoutes.get('/:id', async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  const order = await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?1')
    .bind(id)
    .first<OrderRow>();
  if (!order) {
    return c.json({ error: 'Order not found' }, 404);
  }
  if (order.user_id !== user.id && user.role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  let currentOrder = order;
  if (currentOrder.status === 'pending_payment' && currentOrder.payment_status === 'unpaid') {
    const cancelled = await expireOverdueOrderById(c.env.DB, currentOrder.id);
    if (cancelled) {
      currentOrder = { ...currentOrder, status: 'cancelled' };
    }
  } else if (currentOrder.payment_status === 'paid' && currentOrder.fulfillment_due === 1) {
    await claimAndFulfillPaidOrder(c.env, currentOrder.id);
    currentOrder =
      (await c.env.DB.prepare('SELECT * FROM orders WHERE id = ?1').bind(id).first<OrderRow>()) ??
      currentOrder;
  }
  const detail = await toCustomerOrderDetail(c.env, currentOrder);
  return c.json({ order: detail });
});
