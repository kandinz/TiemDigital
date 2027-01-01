import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { decryptSecret, encryptSecret } from '../../lib/crypto.ts';
import { createId } from '../../lib/ids.ts';
import { recordAuditLog } from '../../services/audit.ts';
import { dispatchProductBroadcast } from '../../services/telegramBroadcast.ts';

export const adminStockRoutes = new Hono<AppEnv>();

adminStockRoutes.get('/', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.fulfillment_mode, p.low_stock_threshold, p.sale_status,
            SUM(CASE WHEN s.status = 'available' THEN 1 ELSE 0 END) AS available_count,
            SUM(CASE WHEN s.status = 'sold' THEN 1 ELSE 0 END) AS sold_count,
            SUM(CASE WHEN s.status = 'defective' THEN 1 ELSE 0 END) AS defective_count
     FROM products p
     LEFT JOIN stock_items s ON s.product_id = p.id
     WHERE p.fulfillment_mode IN ('stock', 'stock_then_supplier')
     GROUP BY p.id, p.name, p.fulfillment_mode, p.low_stock_threshold, p.sale_status
     ORDER BY p.name ASC`,
  ).all();

  return c.json({
    summary: rows.results.map((r) => ({
      productId: r.id,
      productName: r.name,
      fulfillmentMode: r.fulfillment_mode,
      lowStockThreshold: r.low_stock_threshold,
      saleStatus: r.sale_status,
      availableCount: Number(r.available_count ?? 0),
      soldCount: Number(r.sold_count ?? 0),
      defectiveCount: Number(r.defective_count ?? 0),
      isLowStock: Number(r.available_count ?? 0) <= Number(r.low_stock_threshold ?? 0),
    })),
  });
});

const importStockSchema = z.object({
  productId: z.string().min(1),
  costVnd: z.number().int().min(0),
  linesText: z.string().min(1),
});

adminStockRoutes.post('/import', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = importStockSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid stock import data' }, 400);
  }

  const lines = parsed.data.linesText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    return c.json({ error: 'No non-empty lines to import' }, 400);
  }
  if (lines.length > 500) {
    return c.json({ error: 'Maximum 500 lines per import batch' }, 400);
  }

  const product = await c.env.DB.prepare('SELECT id, sale_status FROM products WHERE id = ?1')
    .bind(parsed.data.productId)
    .first<{ id: string; sale_status: string }>();
  if (!product) {
    return c.json({ error: 'Product not found' }, 404);
  }

  const nowMs = Date.now();
  for (const line of lines) {
    const encrypted = await encryptSecret(line, c.env.DELIVERY_KEY);
    await c.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_by, created_at)
       VALUES (?1, ?2, ?3, ?4, 'available', ?5, ?6)`,
    )
      .bind(createId('stk'), parsed.data.productId, encrypted, parsed.data.costVnd, admin.id, nowMs)
      .run();
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'stock_imported',
    entityType: 'product',
    entityId: parsed.data.productId,
    metadata: { importedCount: lines.length, unitCostVnd: parsed.data.costVnd },
    nowMs,
  });

  if (product.sale_status === 'active') {
    const broadcastTask = dispatchProductBroadcast(c.env, {
      kind: 'restock',
      productId: parsed.data.productId,
      nowMs,
    });
    try {
      c.executionCtx.waitUntil(broadcastTask);
    } catch {
      void broadcastTask;
    }
  }

  return c.json({ ok: true, importedCount: lines.length }, 201);
});

const STOCK_ITEM_STATUSES = ['available', 'reserved', 'sold', 'defective'] as const;
/** Nội dung được mã hóa nên tìm kiếm phải giải mã từng món; giới hạn số món quét mỗi lần. */
const SEARCH_SCAN_LIMIT = 1000;

const listItemsSchema = z.object({
  productId: z.string().optional(),
  status: z.enum(STOCK_ITEM_STATUSES).optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

interface StockItemRow {
  id: string;
  product_id: string;
  product_name: string;
  payload_encrypted: string;
  cost_vnd: number;
  status: (typeof STOCK_ITEM_STATUSES)[number];
  created_at: number;
  sold_at: number | null;
  order_code: string | null;
}

/** Danh sách từng món trong kho (đã giải mã) cho quản trị viên, lọc theo sản phẩm, trạng thái và nội dung. */
adminStockRoutes.get('/items', async (c) => {
  const parsed = listItemsSchema.safeParse({
    productId: c.req.query('productId') || undefined,
    status: c.req.query('status') || undefined,
    q: c.req.query('q')?.trim() || undefined,
    page: c.req.query('page') || undefined,
    pageSize: c.req.query('pageSize') || undefined,
  });
  if (!parsed.success) {
    return c.json({ error: 'Invalid stock item filters' }, 400);
  }
  const { productId, status, q, page, pageSize } = parsed.data;
  const offset = (page - 1) * pageSize;
  const filters = [productId ?? null, status ?? null] as const;

  const [countRow, rows] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM stock_items s
       WHERE (?1 IS NULL OR s.product_id = ?1) AND (?2 IS NULL OR s.status = ?2)`,
    )
      .bind(...filters)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT s.id, s.product_id, p.name AS product_name, s.payload_encrypted, s.cost_vnd, s.status,
              s.created_at, s.sold_at, o.order_code
       FROM stock_items s
       JOIN products p ON p.id = s.product_id
       LEFT JOIN order_items oi ON oi.id = s.order_item_id
       LEFT JOIN orders o ON o.id = oi.order_id
       WHERE (?1 IS NULL OR s.product_id = ?1) AND (?2 IS NULL OR s.status = ?2)
       ORDER BY s.created_at DESC, s.rowid DESC
       LIMIT ?3 OFFSET ?4`,
    )
      .bind(...filters, q ? SEARCH_SCAN_LIMIT : pageSize, q ? 0 : offset)
      .all<StockItemRow>(),
  ]);

  const decrypted = await Promise.all(
    rows.results.map(async (row) => {
      let payload: string | null = null;
      try {
        payload = await decryptSecret(row.payload_encrypted, c.env.DELIVERY_KEY);
      } catch {
        // Món hỏng dữ liệu vẫn hiển thị để quản trị viên sửa hoặc xóa.
      }
      return {
        id: row.id,
        productId: row.product_id,
        productName: row.product_name,
        payload,
        costVnd: row.cost_vnd,
        status: row.status,
        createdAt: row.created_at,
        soldAt: row.sold_at,
        orderCode: row.order_code,
      };
    }),
  );

  const filteredTotal = countRow?.cnt ?? 0;
  const needle = q?.toLowerCase();
  const matched = needle
    ? decrypted.filter((item) => item.payload?.toLowerCase().includes(needle))
    : decrypted;

  c.header('Cache-Control', 'no-store');
  return c.json({
    items: needle ? matched.slice(offset, offset + pageSize) : matched,
    total: needle ? matched.length : filteredTotal,
    page,
    pageSize,
    searchTruncated: Boolean(needle) && filteredTotal > SEARCH_SCAN_LIMIT,
  });
});

const updateItemSchema = z
  .object({
    payload: z.string().trim().min(1).max(5000).optional(),
    costVnd: z.number().int().min(0).optional(),
    status: z.enum(['available', 'defective']).optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined));

/** Sửa một món chưa bán; món đã bán hoặc đang giữ chỗ bị khóa để khớp với đơn hàng. */
adminStockRoutes.patch('/items/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const parsed = updateItemSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: 'Invalid stock item data' }, 400);
  }
  const { payload, costVnd, status } = parsed.data;
  const encrypted = payload ? await encryptSecret(payload, c.env.DELIVERY_KEY) : null;

  const beforeRow =
    status === 'available'
      ? await c.env.DB.prepare(
          `SELECT s.product_id, p.sale_status,
                  (SELECT COUNT(*) FROM stock_items s2 WHERE s2.product_id = s.product_id AND s2.status = 'available') AS avail_before
           FROM stock_items s
           JOIN products p ON p.id = s.product_id
           WHERE s.id = ?1`,
        )
          .bind(id)
          .first<{ product_id: string; sale_status: string; avail_before: number }>()
      : null;

  const updated = await c.env.DB.prepare(
    `UPDATE stock_items
     SET payload_encrypted = COALESCE(?1, payload_encrypted),
         cost_vnd = COALESCE(?2, cost_vnd),
         status = COALESCE(?3, status)
     WHERE id = ?4 AND status IN ('available', 'defective')
     RETURNING product_id`,
  )
    .bind(encrypted, costVnd ?? null, status ?? null, id)
    .first<{ product_id: string }>();

  if (!updated) {
    const exists = await c.env.DB.prepare('SELECT id FROM stock_items WHERE id = ?1').bind(id).first();
    return exists
      ? c.json({ error: 'Item này đã bán hoặc đang giữ chỗ nên không thể sửa' }, 409)
      : c.json({ error: 'Stock item not found' }, 404);
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'stock_item_updated',
    entityType: 'stock_item',
    entityId: id,
    metadata: { productId: updated.product_id, payloadChanged: Boolean(payload), costVnd, status },
  });

  if (beforeRow && beforeRow.sale_status === 'active' && Number(beforeRow.avail_before) === 0) {
    const broadcastTask = dispatchProductBroadcast(c.env, {
      kind: 'restock',
      productId: updated.product_id,
    });
    try {
      c.executionCtx.waitUntil(broadcastTask);
    } catch {
      void broadcastTask;
    }
  }
  return c.json({ ok: true });
});

const bulkItemsSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(['delete', 'mark_available', 'mark_defective']),
});

/** Xóa hoặc đổi trạng thái nhiều món cùng lúc; tự bỏ qua món đã bán hoặc đang giữ chỗ. */
adminStockRoutes.post('/items/bulk', async (c) => {
  const admin = c.get('user')!;
  const parsed = bulkItemsSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: 'Invalid bulk stock request' }, 400);
  }
  const { action } = parsed.data;
  const ids = [...new Set(parsed.data.ids)];
  const beforeAvailByProduct = new Map<string, { saleStatus: string; availBefore: number }>();
  if (action === 'mark_available') {
    const preRows = await c.env.DB.prepare(
      `SELECT DISTINCT s.product_id, p.sale_status,
              (SELECT COUNT(*) FROM stock_items s2 WHERE s2.product_id = s.product_id AND s2.status = 'available') AS avail_before
       FROM stock_items s
       JOIN products p ON p.id = s.product_id
       WHERE s.id IN (SELECT value FROM json_each(?1)) AND s.status = 'defective'`,
    )
      .bind(JSON.stringify(ids))
      .all<{ product_id: string; sale_status: string; avail_before: number }>();
    for (const row of preRows.results) {
      beforeAvailByProduct.set(row.product_id, {
        saleStatus: row.sale_status,
        availBefore: Number(row.avail_before ?? 0),
      });
    }
  }
  const where = `WHERE id IN (SELECT value FROM json_each(?1)) AND status IN ('available', 'defective') RETURNING id`;
  const statement =
    action === 'delete'
      ? c.env.DB.prepare(`DELETE FROM stock_items ${where}`).bind(JSON.stringify(ids))
      : c.env.DB.prepare(`UPDATE stock_items SET status = ?2 ${where}`).bind(
          JSON.stringify(ids),
          action === 'mark_available' ? 'available' : 'defective',
        );
  const affectedIds = (await statement.all<{ id: string }>()).results.map((row) => row.id);

  if (affectedIds.length > 0) {
    await recordAuditLog(c.env.DB, {
      actorId: admin.id,
      actorRole: 'admin',
      severity: action === 'delete' ? 'warn' : 'info',
      action: action === 'delete' ? 'stock_items_deleted' : 'stock_items_status_updated',
      entityType: 'stock_item',
      entityId: affectedIds.length === 1 ? affectedIds[0] : null,
      metadata: { action, count: affectedIds.length, ids: affectedIds },
    });

    if (action === 'mark_available' && beforeAvailByProduct.size > 0) {
      for (const [productId, info] of beforeAvailByProduct.entries()) {
        if (info.saleStatus === 'active' && info.availBefore === 0) {
          const check = await c.env.DB.prepare(
            `SELECT COUNT(*) AS cnt FROM stock_items WHERE product_id = ?1 AND status = 'available'`,
          )
            .bind(productId)
            .first<{ cnt: number }>();
          if (Number(check?.cnt ?? 0) > 0) {
            const broadcastTask = dispatchProductBroadcast(c.env, { kind: 'restock', productId });
            try {
              c.executionCtx.waitUntil(broadcastTask);
            } catch {
              void broadcastTask;
            }
          }
        }
      }
    }
  }
  return c.json({ ok: true, affected: affectedIds.length, skipped: ids.length - affectedIds.length });
});
