import { Hono } from 'hono';
import type { AppEnv } from '../types.ts';
import { getSetting } from '../lib/settings.ts';

export const catalogRoutes = new Hono<AppEnv>();

const LOGO_FILENAME_PATTERN = /^logo_[a-f0-9]+\.(png|jpg|webp|gif|svg)$/i;

/** Xác định trạng thái còn hàng/hết hàng hiển thị công khai mà không lộ số lượng tồn kho. */
function computeProductInStock(row: Record<string, unknown>): boolean {
  if (row.sale_status !== 'active') {
    return false;
  }
  const mode = String(row.fulfillment_mode ?? '');
  const stockAvailable = Number(row.stock_available ?? 0);
  const offersTotal = Number(row.offers_total ?? 0);
  const activeOffersInStock = Number(row.active_offers_in_stock ?? 0);

  if (mode === 'stock') {
    return stockAvailable > 0;
  }
  if (mode === 'stock_then_supplier') {
    return stockAvailable > 0 || activeOffersInStock > 0;
  }
  if (mode === 'supplier') {
    return offersTotal === 0 ? true : activeOffersInStock > 0;
  }
  return true;
}

/** Chuyển đổi biến thể sản phẩm sang DTO công khai (tuyệt đối không lộ giá vốn). */
function mapPublicVariant(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    name: String(row.name),
    priceVnd: Number(row.price_vnd ?? 0),
    warrantyType: String(row.warranty_type ?? 'none'),
    warrantyDuration: Number(row.warranty_duration ?? 0),
    warrantyTerms: String(row.warranty_terms ?? ''),
    isDefault: row.is_default === 1,
    sortOrder: Number(row.sort_order ?? 0),
  };
}

catalogRoutes.get('/media/:fileName', async (c) => {
  const fileName = c.req.param('fileName');
  if (!LOGO_FILENAME_PATTERN.test(fileName)) {
    return c.json({ error: 'Media not found' }, 404);
  }
  const stored = await c.env.TICKET_MEDIA.getWithMetadata<{ contentType?: string }>(
    `logos/${fileName}`,
    { type: 'arrayBuffer' },
  );
  if (!stored.value) {
    return c.json({ error: 'Media not found' }, 404);
  }
  const storedContentType = stored.metadata?.contentType || 'application/octet-stream';
  const isSvg =
    fileName.toLowerCase().endsWith('.svg') ||
    storedContentType.toLowerCase().startsWith('image/svg+xml');
  const headers: Record<string, string> = {
    'Content-Type': isSvg ? 'image/svg+xml' : storedContentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  };
  if (isSvg) {
    headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  }
  return new Response(stored.value, {
    status: 200,
    headers,
  });
});

catalogRoutes.get('/support', async (c) => {
  const [zaloUrl, telegramUrl, messengerUrl] = await Promise.all([
    getSetting<string>(c.env.DB, 'support.zalo_url', ''),
    getSetting<string>(c.env.DB, 'support.telegram_url', ''),
    getSetting<string>(c.env.DB, 'support.messenger_url', ''),
  ]);

  return c.json({
    support: {
      zaloUrl,
      telegramUrl,
      messengerUrl,
    },
  });
});

catalogRoutes.get('/categories', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, slug, name, description, logo_url, sort_order
     FROM categories
     WHERE is_active = 1
     ORDER BY sort_order ASC, name ASC`,
  ).all();

  return c.json({
    categories: res.results.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      logoUrl: String(row.logo_url ?? ''),
      sortOrder: row.sort_order,
    })),
  });
});

catalogRoutes.get('/products', async (c) => {
  const category = c.req.query('category')?.trim();
  const q = c.req.query('q')?.trim();

  const clauses: string[] = [`p.sale_status != 'archived'`, `c.is_active = 1`];
  const binds: unknown[] = [];

  if (category) {
    binds.push(category);
    clauses.push(`c.slug = ?${binds.length}`);
  }
  if (q) {
    const like = `%${q}%`;
    binds.push(like, like);
    clauses.push(`(p.name LIKE ?${binds.length - 1} OR p.short_description LIKE ?${binds.length})`);
  }

  const sql = `
    SELECT p.id, p.category_id, c.slug AS category_slug, c.name AS category_name,
           c.sort_order AS category_sort_order,
           p.slug, p.name, p.short_description, p.logo_url, p.fulfillment_mode, p.price_vnd,
           p.sale_status, p.warranty_type, p.warranty_duration, p.warranty_terms,
           p.customer_input_required, p.customer_input_label, p.customer_input_placeholder,
           (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id AND s.status = 'available') AS stock_available,
           (SELECT COUNT(*) FROM product_offers o WHERE o.product_id = p.id) AS offers_total,
           (SELECT COUNT(*) FROM product_offers o JOIN suppliers sup ON sup.id = o.supplier_id WHERE o.product_id = p.id AND o.is_active = 1 AND sup.is_active = 1 AND (o.stock_count IS NULL OR o.stock_count > 0)) AS active_offers_in_stock
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY c.sort_order ASC, CASE WHEN p.sale_status = 'active' THEN 0 ELSE 1 END, p.sort_order ASC, p.name ASC
  `;

  const [res, variantsRes] = await Promise.all([
    c.env.DB.prepare(sql).bind(...binds).all(),
    c.env.DB.prepare(
      `SELECT id, product_id, name, price_vnd, warranty_type, warranty_duration, warranty_terms, is_default, sort_order
       FROM product_variants
       WHERE is_active = 1
       ORDER BY product_id ASC, is_default DESC, sort_order ASC, price_vnd ASC`,
    ).all(),
  ]);

  const variantsByProduct = new Map<string, ReturnType<typeof mapPublicVariant>[]>();
  for (const v of variantsRes.results) {
    const pid = String(v.product_id);
    const list = variantsByProduct.get(pid) ?? [];
    list.push(mapPublicVariant(v));
    variantsByProduct.set(pid, list);
  }

  return c.json({
    products: res.results.map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      categorySlug: row.category_slug,
      categoryName: row.category_name,
      categorySortOrder: Number(row.category_sort_order ?? 0),
      slug: row.slug,
      name: row.name,
      shortDescription: row.short_description,
      logoUrl: String(row.logo_url ?? ''),
      fulfillmentMode: row.fulfillment_mode,
      priceVnd: row.price_vnd,
      saleStatus: row.sale_status,
      warrantyType: row.warranty_type,
      warrantyDuration: row.warranty_duration,
      warrantyTerms: row.warranty_terms,
      customerInputRequired: row.customer_input_required === 1,
      customerInputLabel: row.customer_input_label,
      customerInputPlaceholder: row.customer_input_placeholder,
      inStock: computeProductInStock(row),
      variants: variantsByProduct.get(String(row.id)) ?? [],
    })),
  });
});

catalogRoutes.get('/products/:slug', async (c) => {
  const slug = c.req.param('slug');
  const row = await c.env.DB.prepare(
    `SELECT p.id, p.category_id, c.slug AS category_slug, c.name AS category_name,
            p.slug, p.name, p.short_description, p.description, p.logo_url, p.fulfillment_mode, p.price_vnd,
            p.sale_status, p.warranty_type, p.warranty_duration, p.warranty_terms,
            p.customer_input_required, p.customer_input_label, p.customer_input_placeholder,
            (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id AND s.status = 'available') AS stock_available,
            (SELECT COUNT(*) FROM product_offers o WHERE o.product_id = p.id) AS offers_total,
            (SELECT COUNT(*) FROM product_offers o JOIN suppliers sup ON sup.id = o.supplier_id WHERE o.product_id = p.id AND o.is_active = 1 AND sup.is_active = 1 AND (o.stock_count IS NULL OR o.stock_count > 0)) AS active_offers_in_stock
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.slug = ?1 AND p.sale_status != 'archived' AND c.is_active = 1`,
  )
    .bind(slug)
    .first();

  if (!row) {
    return c.json({ error: 'Product not found' }, 404);
  }

  const variantsRes = await c.env.DB.prepare(
    `SELECT id, product_id, name, price_vnd, warranty_type, warranty_duration, warranty_terms, is_default, sort_order
     FROM product_variants
     WHERE product_id = ?1 AND is_active = 1
     ORDER BY is_default DESC, sort_order ASC, price_vnd ASC`,
  )
    .bind(row.id)
    .all();

  return c.json({
    product: {
      id: row.id,
      categoryId: row.category_id,
      categorySlug: row.category_slug,
      categoryName: row.category_name,
      slug: row.slug,
      name: row.name,
      shortDescription: row.short_description,
      description: row.description,
      logoUrl: String(row.logo_url ?? ''),
      fulfillmentMode: row.fulfillment_mode,
      priceVnd: row.price_vnd,
      saleStatus: row.sale_status,
      warrantyType: row.warranty_type,
      warrantyDuration: row.warranty_duration,
      warrantyTerms: row.warranty_terms,
      customerInputRequired: row.customer_input_required === 1,
      customerInputLabel: row.customer_input_label,
      customerInputPlaceholder: row.customer_input_placeholder,
      inStock: computeProductInStock(row),
      variants: variantsRes.results.map(mapPublicVariant),
    },
  });
});
