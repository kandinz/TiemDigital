import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { createId } from '../../lib/ids.ts';
import { getSetting } from '../../lib/settings.ts';
import { recordAuditLog } from '../../services/audit.ts';
import {
  AUTO_SUPPLIER_OOS_REASON,
  syncSupplierOffersForProduct,
} from '../../services/suppliers.ts';
import { dispatchProductBroadcast } from '../../services/telegramBroadcast.ts';
import { normalizeLogoUrl } from './media.ts';

export const adminProductRoutes = new Hono<AppEnv>();

const productVariantInputSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  name: z.string().min(1).max(120),
  priceVnd: z.number().int().min(0).max(100_000_000),
  costVnd: z.number().int().min(0).nullable().optional(),
  warrantyType: z.enum(['none', 'days', 'months', 'lifetime']).default('none'),
  warrantyDuration: z.number().int().min(0).max(3650).default(0),
  warrantyTerms: z.string().max(2000).default(''),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

type ProductVariantInput = z.infer<typeof productVariantInputSchema>;

/** Đồng bộ toàn bộ biến thể của sản phẩm và trả về biến thể mặc định đang hoạt động (nếu có). */
async function syncProductVariants(
  db: D1Database,
  productId: string,
  variants: ProductVariantInput[],
  nowMs: number,
): Promise<ProductVariantInput | null> {
  const existingRows = await db
    .prepare('SELECT id FROM product_variants WHERE product_id = ?1')
    .bind(productId)
    .all<{ id: string }>();
  const existingIds = new Set(existingRows.results.map((r) => r.id));

  let defaultActiveIndex = variants.findIndex((v) => v.isActive && v.isDefault);
  if (defaultActiveIndex === -1) {
    defaultActiveIndex = variants.findIndex((v) => v.isActive);
  }

  const statements: D1PreparedStatement[] = [
    db.prepare('DELETE FROM product_variants WHERE product_id = ?1').bind(productId),
  ];
  variants.forEach((variant, index) => {
    const id = variant.id && existingIds.has(variant.id) ? variant.id : createId('var');
    const isDefault = index === defaultActiveIndex ? 1 : 0;
    statements.push(
      db
        .prepare(
          `INSERT INTO product_variants (
            id, product_id, name, price_vnd, cost_vnd,
            warranty_type, warranty_duration, warranty_terms,
            is_default, sort_order, is_active, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
        )
        .bind(
          id,
          productId,
          variant.name.trim(),
          variant.priceVnd,
          variant.costVnd ?? null,
          variant.warrantyType,
          variant.warrantyType === 'days' || variant.warrantyType === 'months' ? variant.warrantyDuration : 0,
          variant.warrantyTerms.trim(),
          isDefault,
          index + 1,
          variant.isActive ? 1 : 0,
          nowMs,
        ),
    );
  });

  await db.batch(statements);
  return defaultActiveIndex >= 0 ? variants[defaultActiveIndex] : null;
}

const productOfferInputSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  supplierId: z.string().min(1),
  externalProductId: z.string().min(1).max(160),
  externalProductName: z.string().max(240).default(''),
  priority: z.number().int().min(1).max(100),
  costVnd: z.number().int().min(0),
  originalPrice: z.number().min(0).nullable().optional(),
  originalCurrency: z.string().max(16).nullable().optional(),
  stockCount: z.number().int().min(0).nullable().optional(),
  isActive: z.boolean().default(true),
});

type ProductOfferInput = z.infer<typeof productOfferInputSchema>;

function hasDuplicateOfferPairs(offers: ProductOfferInput[]): boolean {
  const seen = new Set<string>();
  for (const offer of offers) {
    const key = `${offer.supplierId}::${offer.externalProductId.trim()}`;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

/** Đồng bộ danh sách nguồn NCC của sản phẩm, bảo toàn khóa ngoại lịch sử mua hàng và tự mở bán lại nếu có nguồn dự phòng còn hàng. */
async function syncProductOffers(
  db: D1Database,
  productId: string,
  offers: ProductOfferInput[],
  nowMs: number,
): Promise<void> {
  const existingRows = await db
    .prepare(
      'SELECT id, supplier_id, external_product_id FROM product_offers WHERE product_id = ?1',
    )
    .bind(productId)
    .all<{ id: string; supplier_id: string; external_product_id: string }>();

  const existingByPair = new Map<string, string>();
  for (const row of existingRows.results) {
    existingByPair.set(`${row.supplier_id}::${row.external_product_id}`, row.id);
  }

  const keptIds = new Set<string>();
  const sortedOffers = [...offers].sort((a, b) => a.priority - b.priority);

  for (let idx = 0; idx < sortedOffers.length; idx += 1) {
    const offer = sortedOffers[idx];
    const extId = offer.externalProductId.trim();
    const pairKey = `${offer.supplierId}::${extId}`;
    const existingId = existingByPair.get(pairKey);
    const hasStockValue = offer.stockCount !== undefined;
    const stockValue = offer.stockCount ?? null;
    const normalizedCurrency = offer.originalCurrency?.trim().toUpperCase() || null;
    const priority = idx + 1;

    if (existingId) {
      keptIds.add(existingId);
      await db
        .prepare(
          `UPDATE product_offers
           SET external_product_name = ?1,
               priority = ?2,
               cost_vnd = ?3,
               original_price = ?4,
               original_currency = ?5,
               stock_count = CASE WHEN ?6 = 1 THEN ?7 ELSE stock_count END,
               is_active = ?8,
               last_checked_at = CASE WHEN ?6 = 1 THEN ?9 ELSE last_checked_at END,
               updated_at = ?9
           WHERE id = ?10`,
        )
        .bind(
          offer.externalProductName.trim(),
          priority,
          offer.costVnd,
          offer.originalPrice ?? null,
          normalizedCurrency,
          hasStockValue ? 1 : 0,
          stockValue,
          offer.isActive ? 1 : 0,
          nowMs,
          existingId,
        )
        .run();
    } else {
      const newId = createId('ofr');
      keptIds.add(newId);
      await db
        .prepare(
          `INSERT INTO product_offers (
            id, product_id, supplier_id, external_product_id, external_product_name,
            priority, cost_vnd, original_price, original_currency, stock_count,
            is_active, last_checked_at, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)`,
        )
        .bind(
          newId,
          productId,
          offer.supplierId,
          extId,
          offer.externalProductName.trim(),
          priority,
          offer.costVnd,
          offer.originalPrice ?? null,
          normalizedCurrency,
          stockValue,
          offer.isActive ? 1 : 0,
          hasStockValue ? nowMs : null,
          nowMs,
        )
        .run();
    }
  }

  for (const row of existingRows.results) {
    if (!keptIds.has(row.id)) {
      await db
        .prepare('UPDATE supplier_purchases SET offer_id = NULL WHERE offer_id = ?1')
        .bind(row.id)
        .run();
      await db.prepare('DELETE FROM product_offers WHERE id = ?1').bind(row.id).run();
    }
  }

  await maybeReopenAutoOosProduct(db, productId, nowMs);
}

/** Mở bán lại sản phẩm đang ở trạng thái tự động hết hàng nếu đã có ít nhất một nguồn NCC hoạt động còn hàng. */
async function maybeReopenAutoOosProduct(
  db: D1Database,
  productId: string,
  nowMs: number,
): Promise<boolean> {
  const product = await db
    .prepare('SELECT sale_status, pause_reason FROM products WHERE id = ?1')
    .bind(productId)
    .first<{ sale_status: string; pause_reason: string | null }>();
  if (
    !product ||
    product.sale_status !== 'out_of_stock' ||
    product.pause_reason !== AUTO_SUPPLIER_OOS_REASON
  ) {
    return false;
  }

  const inStockRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM product_offers o
       JOIN suppliers s ON s.id = o.supplier_id
       WHERE o.product_id = ?1
         AND o.is_active = 1
         AND s.is_active = 1
         AND (o.stock_count IS NULL OR o.stock_count > 0)`,
    )
    .bind(productId)
    .first<{ cnt: number }>();

  if (Number(inStockRow?.cnt ?? 0) <= 0) {
    return false;
  }

  await db
    .prepare(
      `UPDATE products
       SET sale_status = 'active', pause_reason = NULL, updated_at = ?1
       WHERE id = ?2`,
    )
    .bind(nowMs, productId)
    .run();
  return true;
}

adminProductRoutes.get('/', async (c) => {
  const [categoriesRes, productsRes, offersRes, variantsRes, defaultMarginPct, usdVndRate] = await Promise.all([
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
      `SELECT o.*, s.name AS supplier_name, s.code AS supplier_code,
              s.badge_color AS supplier_badge_color, s.is_active AS supplier_is_active
       FROM product_offers o
       JOIN suppliers s ON s.id = o.supplier_id
       ORDER BY o.product_id ASC, o.priority ASC`,
    ).all(),
    c.env.DB.prepare(
      'SELECT * FROM product_variants ORDER BY product_id ASC, sort_order ASC, price_vnd ASC',
    ).all(),
    getSetting<number>(c.env.DB, 'pricing.default_margin_pct', 15),
    getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500),
  ]);

  const variantsByProduct = new Map<string, Array<Record<string, unknown>>>();
  for (const variant of variantsRes.results) {
    const pid = String(variant.product_id);
    const list = variantsByProduct.get(pid) ?? [];
    list.push({
      id: variant.id,
      name: variant.name,
      priceVnd: Number(variant.price_vnd ?? 0),
      costVnd: variant.cost_vnd === null || variant.cost_vnd === undefined ? null : Number(variant.cost_vnd),
      warrantyType: variant.warranty_type,
      warrantyDuration: Number(variant.warranty_duration ?? 0),
      warrantyTerms: variant.warranty_terms ?? '',
      isDefault: variant.is_default === 1,
      sortOrder: Number(variant.sort_order ?? 0),
      isActive: variant.is_active === 1,
    });
    variantsByProduct.set(pid, list);
  }

  const offersByProduct = new Map<string, Array<Record<string, unknown>>>();
  for (const offer of offersRes.results) {
    const pid = String(offer.product_id);
    const list = offersByProduct.get(pid) ?? [];
    list.push({
      id: offer.id,
      supplierId: offer.supplier_id,
      supplierName: offer.supplier_name,
      supplierCode: offer.supplier_code,
      supplierBadgeColor: offer.supplier_badge_color ?? null,
      supplierIsActive: offer.supplier_is_active === 1,
      externalProductId: offer.external_product_id,
      externalProductName: String(offer.external_product_name ?? ''),
      priority: offer.priority,
      costVnd: offer.cost_vnd,
      originalPrice:
        offer.original_price === null || offer.original_price === undefined
          ? null
          : Number(offer.original_price),
      originalCurrency: offer.original_currency ? String(offer.original_currency) : null,
      stockCount: offer.stock_count,
      isActive: offer.is_active === 1,
      lastCheckedAt: offer.last_checked_at,
      lastError: offer.last_error,
    });
    offersByProduct.set(pid, list);
  }

  return c.json({
    pricingConfig: { defaultMarginPct, usdVndRate },
    categories: categoriesRes.results.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      name: cat.name,
      description: cat.description ?? '',
      logoUrl: String(cat.logo_url ?? ''),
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
      description: p.description,
      logoUrl: String(p.logo_url ?? ''),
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
      variants: variantsByProduct.get(String(p.id)) ?? [],
    })),
  });
});

const productUpsertSchema = z.object({
  categoryId: z.string().min(1),
  slug: z.string().min(2).max(120),
  name: z.string().min(2).max(160),
  description: z.string().max(5000).default(''),
  logoUrl: z.string().max(400).default(''),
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
  variants: z.array(productVariantInputSchema).max(30).optional(),
  offers: z.array(productOfferInputSchema).max(20).optional(),
});

adminProductRoutes.post('/', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = productUpsertSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid product data', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  if (d.offers && hasDuplicateOfferPairs(d.offers)) {
    return c.json({ error: 'Duplicate supplier product offers are not allowed' }, 400);
  }
  const cleanLogoUrl = normalizeLogoUrl(d.logoUrl);
  if (cleanLogoUrl === null) {
    return c.json({ error: 'Invalid logo URL' }, 400);
  }

  const defaultVariant = d.variants
    ? d.variants.find((v) => v.isActive && v.isDefault) ?? d.variants.find((v) => v.isActive) ?? null
    : null;
  const effectivePriceVnd = defaultVariant ? defaultVariant.priceVnd : d.priceVnd;
  const effectiveWarrantyType = defaultVariant ? defaultVariant.warrantyType : d.warrantyType;
  const effectiveWarrantyDuration = defaultVariant
    ? defaultVariant.warrantyType === 'days' || defaultVariant.warrantyType === 'months'
      ? defaultVariant.warrantyDuration
      : 0
    : d.warrantyDuration;

  const id = createId('prod');
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO products (
      id, category_id, slug, name, short_description, description, logo_url,
      fulfillment_mode, pricing_mode, margin_pct, cost_vnd, price_vnd,
      sale_status, warranty_type, warranty_duration, warranty_terms,
      customer_input_required, customer_input_label, customer_input_placeholder,
      low_stock_threshold, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?21)`,
  )
    .bind(
      id,
      d.categoryId,
      d.slug.trim(),
      d.name.trim(),
      '',
      d.description,
      cleanLogoUrl,
      d.fulfillmentMode,
      d.pricingMode,
      d.marginPct ?? null,
      d.costVnd,
      effectivePriceVnd,
      d.saleStatus,
      effectiveWarrantyType,
      effectiveWarrantyDuration,
      d.warrantyTerms,
      d.customerInputRequired ? 1 : 0,
      d.customerInputLabel,
      d.customerInputPlaceholder,
      d.lowStockThreshold,
      nowMs,
    )
    .run();

  if (d.variants !== undefined) {
    await syncProductVariants(c.env.DB, id, d.variants, nowMs);
  }
  if (d.offers !== undefined) {
    await syncProductOffers(c.env.DB, id, d.offers, nowMs);
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_created',
    entityType: 'product',
    entityId: id,
    metadata: {
      name: d.name,
      priceVnd: effectivePriceVnd,
      variantCount: d.variants?.length ?? 0,
      offerCount: d.offers?.length ?? 0,
    },
    nowMs,
  });

  if (d.saleStatus === 'active') {
    const broadcastTask = dispatchProductBroadcast(c.env, {
      kind: 'new_product',
      productId: id,
      nowMs,
    });
    try {
      c.executionCtx.waitUntil(broadcastTask);
    } catch {
      void broadcastTask;
    }
  }

  return c.json({ id }, 201);
});

adminProductRoutes.put('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const existingRow = await c.env.DB.prepare('SELECT sale_status FROM products WHERE id = ?1')
    .bind(id)
    .first<{ sale_status: string }>();
  const raw = await c.req.json();
  const parsed = productUpsertSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid product data', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  if (d.offers && hasDuplicateOfferPairs(d.offers)) {
    return c.json({ error: 'Duplicate supplier product offers are not allowed' }, 400);
  }
  const cleanLogoUrl = normalizeLogoUrl(d.logoUrl);
  if (cleanLogoUrl === null) {
    return c.json({ error: 'Invalid logo URL' }, 400);
  }

  const defaultVariant = d.variants
    ? d.variants.find((v) => v.isActive && v.isDefault) ?? d.variants.find((v) => v.isActive) ?? null
    : null;
  const effectivePriceVnd = defaultVariant ? defaultVariant.priceVnd : d.priceVnd;
  const effectiveWarrantyType = defaultVariant ? defaultVariant.warrantyType : d.warrantyType;
  const effectiveWarrantyDuration = defaultVariant
    ? defaultVariant.warrantyType === 'days' || defaultVariant.warrantyType === 'months'
      ? defaultVariant.warrantyDuration
      : 0
    : d.warrantyDuration;

  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE products
     SET category_id = ?1, slug = ?2, name = ?3, short_description = ?4, description = ?5, logo_url = ?6,
         fulfillment_mode = ?7, pricing_mode = ?8, margin_pct = ?9, cost_vnd = ?10, price_vnd = ?11,
         pending_cost_vnd = NULL, sale_status = ?12, pause_reason = NULL,
         warranty_type = ?13, warranty_duration = ?14, warranty_terms = ?15,
         customer_input_required = ?16, customer_input_label = ?17, customer_input_placeholder = ?18,
         low_stock_threshold = ?19, updated_at = ?20
     WHERE id = ?21`,
  )
    .bind(
      d.categoryId,
      d.slug.trim(),
      d.name.trim(),
      '',
      d.description,
      cleanLogoUrl,
      d.fulfillmentMode,
      d.pricingMode,
      d.marginPct ?? null,
      d.costVnd,
      effectivePriceVnd,
      d.saleStatus,
      effectiveWarrantyType,
      effectiveWarrantyDuration,
      d.warrantyTerms,
      d.customerInputRequired ? 1 : 0,
      d.customerInputLabel,
      d.customerInputPlaceholder,
      d.lowStockThreshold,
      nowMs,
      id,
    )
    .run();

  if (d.variants !== undefined) {
    await syncProductVariants(c.env.DB, id, d.variants, nowMs);
  }
  if (d.offers !== undefined) {
    await syncProductOffers(c.env.DB, id, d.offers, nowMs);
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_updated',
    entityType: 'product',
    entityId: id,
    metadata: {
      name: d.name,
      priceVnd: effectivePriceVnd,
      saleStatus: d.saleStatus,
      variantCount: d.variants?.length ?? undefined,
      offerCount: d.offers?.length ?? undefined,
    },
    nowMs,
  });

  if (existingRow?.sale_status === 'out_of_stock' && d.saleStatus === 'active') {
    const broadcastTask = dispatchProductBroadcast(c.env, {
      kind: 'restock',
      productId: id,
      nowMs,
    });
    try {
      c.executionCtx.waitUntil(broadcastTask);
    } catch {
      void broadcastTask;
    }
  }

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
         pause_reason = NULL,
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

  if (existing.sale_status === 'out_of_stock' && saleStatus === 'active') {
    const broadcastTask = dispatchProductBroadcast(c.env, {
      kind: 'restock',
      productId: id,
      nowMs,
    });
    try {
      c.executionCtx.waitUntil(broadcastTask);
    } catch {
      void broadcastTask;
    }
  }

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
  externalProductId: z.string().min(1).max(160),
  externalProductName: z.string().max(240).default(''),
  priority: z.number().int().min(1).max(100),
  costVnd: z.number().int().min(0),
  originalPrice: z.number().min(0).nullable().optional(),
  originalCurrency: z.string().max(16).nullable().optional(),
  stockCount: z.number().int().min(0).nullable().optional(),
  isActive: z.boolean().default(true),
});

adminProductRoutes.post('/:id/offers', async (c) => {
  const productId = c.req.param('id');
  const raw = await c.req.json();
  const parsed = offerSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid offer payload', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const id = createId('ofr');
  const nowMs = Date.now();
  const hasStockValue = d.stockCount !== undefined;
  const normalizedCurrency = d.originalCurrency?.trim().toUpperCase() || null;

  await c.env.DB.prepare(
    `INSERT INTO product_offers (
      id, product_id, supplier_id, external_product_id, external_product_name,
      priority, cost_vnd, original_price, original_currency, stock_count,
      is_active, last_checked_at, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
    ON CONFLICT(product_id, supplier_id, external_product_id) DO UPDATE SET
      external_product_name = CASE WHEN excluded.external_product_name != '' THEN excluded.external_product_name ELSE product_offers.external_product_name END,
      priority = excluded.priority,
      cost_vnd = excluded.cost_vnd,
      original_price = COALESCE(excluded.original_price, product_offers.original_price),
      original_currency = COALESCE(excluded.original_currency, product_offers.original_currency),
      stock_count = CASE WHEN ?14 = 1 THEN excluded.stock_count ELSE product_offers.stock_count END,
      is_active = excluded.is_active,
      last_checked_at = CASE WHEN ?14 = 1 THEN excluded.last_checked_at ELSE product_offers.last_checked_at END,
      updated_at = excluded.updated_at`,
  )
    .bind(
      id,
      productId,
      d.supplierId,
      d.externalProductId.trim(),
      d.externalProductName.trim(),
      d.priority,
      d.costVnd,
      d.originalPrice ?? null,
      normalizedCurrency,
      d.stockCount ?? null,
      d.isActive ? 1 : 0,
      hasStockValue ? nowMs : null,
      nowMs,
      hasStockValue ? 1 : 0,
    )
    .run();

  const reopened = await maybeReopenAutoOosProduct(c.env.DB, productId, nowMs);
  if (reopened) {
    const broadcastTask = dispatchProductBroadcast(c.env, {
      kind: 'restock',
      productId,
      nowMs,
    });
    try {
      c.executionCtx.waitUntil(broadcastTask);
    } catch {
      void broadcastTask;
    }
  }
  return c.json({ ok: true, id, reopened }, 201);
});

const batchOffersSchema = z.object({
  offers: z.array(productOfferInputSchema).max(20),
});

adminProductRoutes.put('/:id/offers', async (c) => {
  const admin = c.get('user')!;
  const productId = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id, name FROM products WHERE id = ?1')
    .bind(productId)
    .first<{ id: string; name: string }>();
  if (!existing) {
    return c.json({ error: 'Product not found' }, 404);
  }
  const raw = await c.req.json();
  const parsed = batchOffersSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid offers payload', issues: parsed.error.issues }, 400);
  }
  if (hasDuplicateOfferPairs(parsed.data.offers)) {
    return c.json({ error: 'Duplicate supplier product offers are not allowed' }, 400);
  }
  const nowMs = Date.now();
  const prevStatusRow = await c.env.DB.prepare('SELECT sale_status FROM products WHERE id = ?1')
    .bind(productId)
    .first<{ sale_status: string }>();
  await syncProductOffers(c.env.DB, productId, parsed.data.offers, nowMs);
  const nextStatusRow = await c.env.DB.prepare('SELECT sale_status FROM products WHERE id = ?1')
    .bind(productId)
    .first<{ sale_status: string }>();
  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'product_offers_updated',
    entityType: 'product',
    entityId: productId,
    metadata: { name: existing.name, offerCount: parsed.data.offers.length },
    nowMs,
  });
  if (prevStatusRow?.sale_status === 'out_of_stock' && nextStatusRow?.sale_status === 'active') {
    const broadcastTask = dispatchProductBroadcast(c.env, {
      kind: 'restock',
      productId,
      nowMs,
    });
    try {
      c.executionCtx.waitUntil(broadcastTask);
    } catch {
      void broadcastTask;
    }
  }
  return c.json({ ok: true, offerCount: parsed.data.offers.length });
});

adminProductRoutes.post('/:id/sync-offers', async (c) => {
  const productId = c.req.param('id');
  const summary = await syncSupplierOffersForProduct(c.env, productId);
  if (!summary) {
    return c.json({ error: 'Product not found' }, 404);
  }
  return c.json({ ok: true, ...summary });
});

adminProductRoutes.delete('/:id/offers/:offerId', async (c) => {
  const productId = c.req.param('id');
  const offerId = c.req.param('offerId');
  await c.env.DB.prepare('UPDATE supplier_purchases SET offer_id = NULL WHERE offer_id = ?1')
    .bind(offerId)
    .run();
  await c.env.DB.prepare('DELETE FROM product_offers WHERE id = ?1 AND product_id = ?2')
    .bind(offerId, productId)
    .run();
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
