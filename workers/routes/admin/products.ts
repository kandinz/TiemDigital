import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { createId } from '../../lib/ids.ts';
import { recordAuditLog } from '../../services/audit.ts';

export const adminProductRoutes = new Hono<AppEnv>();

adminProductRoutes.get('/', async (c) => {
  const [categoriesRes, productsRes, offersRes] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM categories ORDER BY sort_order ASC, name ASC').all(),
    c.env.DB.prepare(
      `SELECT p.*, c.name AS category_name,
              (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id AND s.status = 'available') AS stock_available,
              (SELECT COUNT(*) FROM order_items oi WHERE oi.product_id = p.id) AS order_count
       FROM products p
       JOIN categories c ON c.id = p.category_id
       ORDER BY p.sort_order ASC, p.created_at DESC`,
    ).all(),
    c.env.DB.prepare(
      `SELECT o.*, s.name AS supplier_name, s.code AS supplier_code
       FROM product_offers o
       JOIN suppliers s ON s.id = o.supplier_id
       ORDER BY o.product_id ASC, o.priority ASC`,
    ).all(),
  ]);

  const offersByProduct = new Map<string, Array<Record<string, unknown>>>();
  for (const offer of offersRes.results) {
    const pid = String(offer.product_id);
    const list = offersByProduct.get(pid) ?? [];
    list.push({
      id: offer.id,
      supplierId: offer.supplier_id,
      supplierName: offer.supplier_name,
      supplierCode: offer.supplier_code,
      externalProductId: offer.external_product_id,
      priority: offer.priority,
      costVnd: offer.cost_vnd,
      stockCount: offer.stock_count,
      isActive: offer.is_active === 1,
      lastCheckedAt: offer.last_checked_at,
      lastError: offer.last_error,
    });
    offersByProduct.set(pid, list);
  }

  return c.json({
    categories: categoriesRes.results.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      name: cat.name,
      description: cat.description ?? '',
      defaultMarginPct: cat.default_margin_pct,
      sortOrder: Number(cat.sort_order ?? 0),
      isActive: cat.is_active === 1,
    })),
    products: productsRes.results.map((p) => ({
      id: p.id,
      categoryId: p.category_id,
      categoryName: p.category_name,
      slug: p.slug,
      name: p.name,
      shortDescription: p.short_description,
      description: p.description,
      fulfillmentMode: p.fulfillment_mode,
      pricingMode: p.pricing_mode,
      marginPct: p.margin_pct,
      costVnd: p.cost_vnd,
      priceVnd: p.price_vnd,
      pendingCostVnd: p.pending_cost_vnd,
      saleStatus: p.sale_status,
      pauseReason: p.pause_reason,
      warrantyType: p.warranty_type,
      warrantyDuration: p.warranty_duration,
      warrantyTerms: p.warranty_terms,
      customerInputRequired: p.customer_input_required === 1,
      customerInputLabel: p.customer_input_label,
      customerInputPlaceholder: p.customer_input_placeholder,
      lowStockThreshold: p.low_stock_threshold,
      stockAvailable: p.stock_available,
      orderCount: Number(p.order_count ?? 0),
      offers: offersByProduct.get(String(p.id)) ?? [],
    })),
  });
});

const productUpsertSchema = z.object({
  categoryId: z.string().min(1),
  slug: z.string().min(2).max(120),
  name: z.string().min(2).max(160),
  shortDescription: z.string().max(300).default(''),
  description: z.string().max(5000).default(''),
  fulfillmentMode: z.enum(['stock', 'supplier', 'manual', 'stock_then_supplier']),
  pricingMode: z.enum(['auto_margin', 'fixed']),
  marginPct: z.number().min(0).max(500).nullable().optional(),
  costVnd: z.number().int().min(0),
  priceVnd: z.number().int().min(0).max(100_000_000),
  saleStatus: z.enum(['active', 'paused_price_anomaly', 'paused_loss_risk', 'out_of_stock', 'archived']).default('active'),
  warrantyType: z.enum(['none', 'days', 'months', 'lifetime']).default('none'),
  warrantyDuration: z.number().int().min(0).max(3650).default(0),
  warrantyTerms: z.string().max(2000).default(''),
  customerInputRequired: z.boolean().default(false),
  customerInputLabel: z.string().max(160).default(''),
  customerInputPlaceholder: z.string().max(160).default(''),
  lowStockThreshold: z.number().int().min(0).max(1000).default(5),
});

adminProductRoutes.post('/', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = productUpsertSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid product data', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const id = createId('prod');
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO products (
      id, category_id, slug, name, short_description, description,
      fulfillment_mode, pricing_mode, margin_pct, cost_vnd, price_vnd,
      sale_status, warranty_type, warranty_duration, warranty_terms,
      customer_input_required, customer_input_label, customer_input_placeholder,
      low_stock_threshold, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?20)`,
  )
    .bind(
      id,
      d.categoryId,
      d.slug.trim(),
      d.name.trim(),
      d.shortDescription,
      d.description,
      d.fulfillmentMode,
      d.pricingMode,
      d.marginPct ?? null,
      d.costVnd,
      d.priceVnd,
      d.saleStatus,
      d.warrantyType,
      d.warrantyDuration,
      d.warrantyTerms,
      d.customerInputRequired ? 1 : 0,
      d.customerInputLabel,
      d.customerInputPlaceholder,
      d.lowStockThreshold,
      nowMs,
    )
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_created',
    entityType: 'product',
    entityId: id,
    metadata: { name: d.name, priceVnd: d.priceVnd },
    nowMs,
  });

  return c.json({ id }, 201);
});

adminProductRoutes.put('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = productUpsertSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid product data', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE products
     SET category_id = ?1, slug = ?2, name = ?3, short_description = ?4, description = ?5,
         fulfillment_mode = ?6, pricing_mode = ?7, margin_pct = ?8, cost_vnd = ?9, price_vnd = ?10,
         pending_cost_vnd = NULL, sale_status = ?11, pause_reason = NULL,
         warranty_type = ?12, warranty_duration = ?13, warranty_terms = ?14,
         customer_input_required = ?15, customer_input_label = ?16, customer_input_placeholder = ?17,
         low_stock_threshold = ?18, updated_at = ?19
     WHERE id = ?20`,
  )
    .bind(
      d.categoryId,
      d.slug.trim(),
      d.name.trim(),
      d.shortDescription,
      d.description,
      d.fulfillmentMode,
      d.pricingMode,
      d.marginPct ?? null,
      d.costVnd,
      d.priceVnd,
      d.saleStatus,
      d.warrantyType,
      d.warrantyDuration,
      d.warrantyTerms,
      d.customerInputRequired ? 1 : 0,
      d.customerInputLabel,
      d.customerInputPlaceholder,
      d.lowStockThreshold,
      nowMs,
      id,
    )
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_updated',
    entityType: 'product',
    entityId: id,
    metadata: { name: d.name, priceVnd: d.priceVnd, saleStatus: d.saleStatus },
    nowMs,
  });

  return c.json({ ok: true });
});

const productStatusSchema = z.object({
  saleStatus: z.enum(['active', 'out_of_stock', 'archived']),
});

adminProductRoutes.patch('/:id/status', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = productStatusSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid status payload', issues: parsed.error.issues }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, name, sale_status FROM products WHERE id = ?1',
  )
    .bind(id)
    .first<{ id: string; name: string; sale_status: string }>();
  if (!existing) {
    return c.json({ error: 'Product not found' }, 404);
  }

  const { saleStatus } = parsed.data;
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE products
     SET sale_status = ?1,
         pause_reason = CASE WHEN ?1 = 'active' THEN NULL ELSE pause_reason END,
         pending_cost_vnd = CASE WHEN ?1 = 'active' THEN NULL ELSE pending_cost_vnd END,
         updated_at = ?2
     WHERE id = ?3`,
  )
    .bind(saleStatus, nowMs, id)
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_status_updated',
    entityType: 'product',
    entityId: id,
    metadata: { name: existing.name, from: existing.sale_status, to: saleStatus },
    nowMs,
  });

  return c.json({ ok: true, saleStatus });
});

adminProductRoutes.delete('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare(
    'SELECT id, name, slug FROM products WHERE id = ?1',
  )
    .bind(id)
    .first<{ id: string; name: string; slug: string }>();
  if (!existing) {
    return c.json({ error: 'Product not found' }, 404);
  }

  const orderCountRow = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM order_items WHERE product_id = ?1',
  )
    .bind(id)
    .first<{ cnt: number }>();
  if (Number(orderCountRow?.cnt ?? 0) > 0) {
    return c.json({ error: 'Cannot delete product that already has orders; hide it instead' }, 409);
  }

  const nowMs = Date.now();
  await c.env.DB.prepare('DELETE FROM products WHERE id = ?1').bind(id).run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_deleted',
    entityType: 'product',
    entityId: id,
    metadata: { name: existing.name, slug: existing.slug },
    nowMs,
  });

  return c.json({ ok: true });
});

const offerSchema = z.object({
  supplierId: z.string().min(1),
  externalProductId: z.string().min(1),
  priority: z.number().int().min(1).max(100),
  costVnd: z.number().int().min(0),
  isActive: z.boolean().default(true),
});

adminProductRoutes.post('/:id/offers', async (c) => {
  const productId = c.req.param('id');
  const raw = await c.req.json();
  const parsed = offerSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid offer payload' }, 400);
  }
  const d = parsed.data;
  const id = createId('ofr');
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO product_offers (
      id, product_id, supplier_id, external_product_id, priority, cost_vnd, is_active, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
    ON CONFLICT(product_id, supplier_id, external_product_id) DO UPDATE SET
      priority = excluded.priority,
      cost_vnd = excluded.cost_vnd,
      is_active = excluded.is_active,
      updated_at = excluded.updated_at`,
  )
    .bind(id, productId, d.supplierId, d.externalProductId, d.priority, d.costVnd, d.isActive ? 1 : 0, nowMs)
    .run();
  return c.json({ ok: true, id }, 201);
});

adminProductRoutes.delete('/:id/offers/:offerId', async (c) => {
  const offerId = c.req.param('offerId');
  await c.env.DB.prepare('DELETE FROM product_offers WHERE id = ?1').bind(offerId).run();
  return c.json({ ok: true });
});

const categorySchema = z.object({
  slug: z.string().min(2).max(80),
  name: z.string().min(2).max(120),
  description: z.string().max(400).default(''),
  defaultMarginPct: z.number().min(0).max(500).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).default(99),
  isActive: z.boolean().default(true),
});

adminProductRoutes.post('/categories', async (c) => {
  const raw = await c.req.json();
  const parsed = categorySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid category payload', issues: parsed.error.issues }, 400);
  }
  const id = createId('cat');
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO categories (id, slug, name, description, default_margin_pct, sort_order, is_active, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`,
  )
    .bind(
      id,
      parsed.data.slug.trim(),
      parsed.data.name.trim(),
      parsed.data.description,
      parsed.data.defaultMarginPct ?? null,
      parsed.data.sortOrder,
      parsed.data.isActive ? 1 : 0,
      nowMs,
    )
    .run();
  return c.json({ ok: true, id }, 201);
});

adminProductRoutes.put('/categories/:id', async (c) => {
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = categorySchema.partial().safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid category update', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE categories
     SET slug = COALESCE(?1, slug),
         name = COALESCE(?2, name),
         description = COALESCE(?3, description),
         default_margin_pct = CASE WHEN ?4 = 1 THEN ?5 ELSE default_margin_pct END,
         sort_order = COALESCE(?6, sort_order),
         is_active = COALESCE(?7, is_active),
         updated_at = ?8
     WHERE id = ?9`,
  )
    .bind(
      d.slug?.trim() ?? null,
      d.name?.trim() ?? null,
      d.description ?? null,
      d.defaultMarginPct !== undefined ? 1 : 0,
      d.defaultMarginPct ?? null,
      d.sortOrder ?? null,
      d.isActive === undefined ? null : d.isActive ? 1 : 0,
      nowMs,
      id,
    )
    .run();
  return c.json({ ok: true });
});

const approvePriceSchema = z.object({
  costVnd: z.number().int().min(0).optional(),
  priceVnd: z.number().int().min(0).max(100_000_000).optional(),
});

adminProductRoutes.post('/:id/approve-price', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const raw = await c.req.json().catch(() => ({}));
  const parsed = approvePriceSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid price approval payload' }, 400);
  }
  const product = await c.env.DB.prepare(
    'SELECT cost_vnd, price_vnd, pending_cost_vnd FROM products WHERE id = ?1',
  )
    .bind(id)
    .first<{ cost_vnd: number; price_vnd: number; pending_cost_vnd: number | null }>();
  if (!product) {
    return c.json({ error: 'Product not found' }, 404);
  }

  const nextCost = parsed.data.costVnd ?? product.pending_cost_vnd ?? product.cost_vnd;
  const nextPrice = parsed.data.priceVnd ?? product.price_vnd;
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE products
     SET cost_vnd = ?1,
         price_vnd = ?2,
         pending_cost_vnd = NULL,
         sale_status = 'active',
         pause_reason = NULL,
         updated_at = ?3
     WHERE id = ?4`,
  )
    .bind(nextCost, nextPrice, nowMs, id)
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_price_approved',
    entityType: 'product',
    entityId: id,
    metadata: { nextCost, nextPrice },
    nowMs,
  });
  return c.json({ ok: true, costVnd: nextCost, priceVnd: nextPrice });
});
