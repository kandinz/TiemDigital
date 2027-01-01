import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, WarrantyType } from '../../types.ts';
import { encryptSecret } from '../../lib/crypto.ts';
import { createId } from '../../lib/ids.ts';
import { calculateWarrantyExpiresAt } from '../../lib/warranty.ts';
import { recordAuditLog } from '../../services/audit.ts';
import { fulfillOrder } from '../../services/orders.ts';
import { expireOverdueOrderById, expireOverduePaymentIntents } from '../../services/payments.ts';
import { countCoveredUnits } from '../../services/suppliers.ts';
import { notifyCustomerOrderUpdate } from '../../services/telegramBroadcast.ts';

export const adminOrderRoutes = new Hono<AppEnv>();

adminOrderRoutes.get('/', async (c) => {
  await expireOverduePaymentIntents(c.env.DB);
  const status = c.req.query('status')?.trim();
  const rows = status
    ? await c.env.DB.prepare(
        `SELECT o.*, u.username AS user_username
         FROM orders o
         JOIN user u ON u.id = o.user_id
         WHERE o.status = ?1
         ORDER BY o.created_at DESC
         LIMIT 100`,
      )
        .bind(status)
        .all()
    : await c.env.DB.prepare(
        `SELECT o.*, u.username AS user_username
         FROM orders o
         JOIN user u ON u.id = o.user_id
         ORDER BY o.created_at DESC
         LIMIT 100`,
      ).all();

  return c.json({
    orders: rows.results.map((r) => ({
      id: r.id,
      orderCode: r.order_code,
      userId: r.user_id,
      userUsername: r.user_username,
      status: r.status,
      paymentMethod: r.payment_method,
      paymentStatus: r.payment_status,
      totalVnd: r.total_vnd,
      costTotalVnd: r.cost_total_vnd,
      profitVnd: Number(r.total_vnd) - Number(r.cost_total_vnd),
      paidAt: r.paid_at,
      deliveredAt: r.delivered_at,
      createdAt: r.created_at,
    })),
  });
});

adminOrderRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  await expireOverdueOrderById(c.env.DB, id);
  const order = await c.env.DB.prepare(
    `SELECT o.*, u.name AS user_name, u.username AS user_username
     FROM orders o
     JOIN user u ON u.id = o.user_id
     WHERE o.id = ?1`,
  )
    .bind(id)
    .first();
  if (!order) {
    return c.json({ error: 'Order not found' }, 404);
  }
  const [items, purchases, delivered] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM order_items WHERE order_id = ?1').bind(id).all(),
    c.env.DB.prepare(
      `SELECT p.*, s.code AS supplier_code, s.name AS supplier_name
       FROM supplier_purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.order_id = ?1
       ORDER BY p.created_at DESC`,
    )
      .bind(id)
      .all(),
    c.env.DB.prepare(
      `SELECT id, order_item_id, source_type, supplier_id, cost_vnd, status, warranty_type, warranty_expires_at, delivered_at
       FROM delivered_items WHERE order_id = ?1 ORDER BY delivered_at ASC`,
    )
      .bind(id)
      .all(),
  ]);

  return c.json({
    order: {
      id: order.id,
      orderCode: order.order_code,
      userName: order.user_name,
      userUsername: order.user_username,
      status: order.status,
      paymentMethod: order.payment_method,
      paymentStatus: order.payment_status,
      totalVnd: order.total_vnd,
      costTotalVnd: order.cost_total_vnd,
      profitVnd: Number(order.total_vnd) - Number(order.cost_total_vnd),
      createdAt: order.created_at,
      paidAt: order.paid_at,
      deliveredAt: order.delivered_at,
    },
    items: items.results,
    supplierPurchases: purchases.results,
    deliveredItems: delivered.results,
  });
});

const retrySchema = z.object({ supplierChecked: z.boolean().optional() });

/** Giao lại phần còn thiếu; phần đang chờ NCC trả kết quả thì không mua thêm. */
adminOrderRoutes.post('/:id/retry-fulfillment', async (c) => {
  const id = c.req.param('id');
  const parsed = retrySchema.safeParse(await c.req.json().catch(() => ({})));
  const unverified = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM supplier_purchases WHERE order_id = ?1 AND status = 'escalated_ticket'`,
  )
    .bind(id)
    .first<{ cnt: number }>();
  if ((unverified?.cnt ?? 0) > 0 && !(parsed.success && parsed.data.supplierChecked)) {
    return c.json(
      { error: 'Đơn có lần mua chưa rõ kết quả. Kiểm tra trên trang NCC rồi xác nhận trước khi thử giao lại.' },
      409,
    );
  }

  const status = await fulfillOrder(c.env, id);
  const items = await c.env.DB.prepare('SELECT id FROM order_items WHERE order_id = ?1')
    .bind(id)
    .all<{ id: string }>();
  let waitingUnits = 0;
  for (const item of items.results) {
    waitingUnits += (await countCoveredUnits(c.env.DB, item.id)).inFlight;
  }
  if (status === 'delivered' || status === 'partial') {
    const notifyTask = notifyCustomerOrderUpdate(c.env, id, {
      heading: '📦 <b>CẬP NHẬT GIAO HÀNG ĐƠN HÀNG</b>',
    });
    try {
      c.executionCtx.waitUntil(notifyTask);
    } catch {
      void notifyTask;
    }
  }
  return c.json({ ok: true, status, waitingUnits });
});

const manualDeliverSchema = z.object({
  orderItemId: z.string().min(1),
  payloads: z.array(z.string().min(1)).min(1).max(50),
  unitCostVnd: z.number().int().min(0).optional(),
});

adminOrderRoutes.post('/:id/manual-deliver', async (c) => {
  const admin = c.get('user')!;
  const orderId = c.req.param('id');
  const raw = await c.req.json();
  const parsed = manualDeliverSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid manual delivery payload', issues: parsed.error.issues }, 400);
  }
  const order = await c.env.DB.prepare('SELECT id, payment_status FROM orders WHERE id = ?1')
    .bind(orderId)
    .first<{ id: string; payment_status: string }>();
  if (!order) {
    return c.json({ error: 'Order not found' }, 404);
  }
  if (order.payment_status !== 'paid') {
    return c.json({ error: 'Cannot deliver an unpaid order' }, 409);
  }
  const item = await c.env.DB.prepare(
    'SELECT id, unit_cost_vnd, warranty_type, warranty_duration FROM order_items WHERE id = ?1 AND order_id = ?2',
  )
    .bind(parsed.data.orderItemId, orderId)
    .first<{ id: string; unit_cost_vnd: number; warranty_type: WarrantyType; warranty_duration: number }>();
  if (!item) {
    return c.json({ error: 'Order item not found' }, 404);
  }

  const nowMs = Date.now();
  const expiresAt = calculateWarrantyExpiresAt(item.warranty_type, item.warranty_duration, nowMs);
  const unitCost = parsed.data.unitCostVnd ?? item.unit_cost_vnd;
  for (const rawPayload of parsed.data.payloads) {
    const encrypted = await encryptSecret(rawPayload.trim(), c.env.DELIVERY_KEY);
    await c.env.DB.prepare(
      `INSERT INTO delivered_items (
        id, order_id, order_item_id, payload_encrypted, source_type,
        cost_vnd, status, warranty_type, warranty_expires_at, delivered_at, created_at
      ) VALUES (?1, ?2, ?3, ?4, 'manual', ?5, 'active', ?6, ?7, ?8, ?8)`,
    )
      .bind(createId('dlv'), orderId, item.id, encrypted, unitCost, item.warranty_type, expiresAt, nowMs)
      .run();
  }

  await c.env.DB.prepare(
    `UPDATE order_items
     SET delivered_quantity = (
       SELECT COUNT(*) FROM delivered_items WHERE order_item_id = ?1 AND status = 'active'
     ), updated_at = ?2
     WHERE id = ?1`,
  )
    .bind(item.id, nowMs)
    .run();

  await c.env.DB.prepare(
    `UPDATE orders
     SET status = CASE
       WHEN (SELECT SUM(delivered_quantity) FROM order_items WHERE order_id = ?1) >= (SELECT SUM(quantity) FROM order_items WHERE order_id = ?1)
         THEN 'delivered'
       ELSE 'partial'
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
    .bind(orderId, nowMs)
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'order_manual_delivered',
    entityType: 'order',
    entityId: orderId,
    metadata: { orderItemId: item.id, deliveredCount: parsed.data.payloads.length },
    nowMs,
  });

  const notifyTask = notifyCustomerOrderUpdate(c.env, orderId, {
    heading: '📦 <b>ADMIN ĐÃ GIAO HÀNG CHO ĐƠN CỦA BẠN</b>',
    nowMs,
  });
  try {
    c.executionCtx.waitUntil(notifyTask);
  } catch {
    void notifyTask;
  }

  return c.json({ ok: true, deliveredCount: parsed.data.payloads.length });
});
