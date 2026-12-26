import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { encryptSecret } from '../../lib/crypto.ts';
import { createId } from '../../lib/ids.ts';
import { recordAuditLog } from '../../services/audit.ts';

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

  return c.json({ ok: true, importedCount: lines.length }, 201);
});
