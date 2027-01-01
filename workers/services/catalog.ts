export interface PublicCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
  logoUrl: string;
  sortOrder: number;
  productCount: number;
}

export interface PublicProductVariant {
  id: string;
  name: string;
  priceVnd: number;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  isDefault: boolean;
  sortOrder: number;
}

export interface PublicProductSummary {
  id: string;
  categoryId: string;
  categorySlug: string;
  categoryName: string;
  categorySortOrder: number;
  slug: string;
  name: string;
  logoUrl: string;
  fulfillmentMode: string;
  priceVnd: number;
  saleStatus: string;
  warrantyType: string;
  warrantyDuration: number;
  warrantyTerms: string;
  customerInputRequired: boolean;
  customerInputLabel: string;
  customerInputPlaceholder: string;
  inStock: boolean;
  variants: PublicProductVariant[];
}

export interface PublicProductDetail extends PublicProductSummary {
  description: string;
}

/**
 * Chuẩn hóa chuỗi tiếng Việt để tìm kiếm không phân biệt dấu và chữ hoa/thường.
 */
export function normalizeVietnameseSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

/**
 * Xác định trạng thái còn hàng/hết hàng hiển thị công khai mà không lộ số lượng tồn kho hay giá vốn.
 */
export function computeProductInStock(row: Record<string, unknown>): boolean {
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

function mapPublicVariant(row: Record<string, unknown>): PublicProductVariant {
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

function mapPublicProductSummary(
  row: Record<string, unknown>,
  variants: PublicProductVariant[],
): PublicProductSummary {
  return {
    id: String(row.id),
    categoryId: String(row.category_id),
    categorySlug: String(row.category_slug),
    categoryName: String(row.category_name),
    categorySortOrder: Number(row.category_sort_order ?? 0),
    slug: String(row.slug),
    name: String(row.name),
    logoUrl: String(row.logo_url ?? ''),
    fulfillmentMode: String(row.fulfillment_mode),
    priceVnd: Number(row.price_vnd ?? 0),
    saleStatus: String(row.sale_status),
    warrantyType: String(row.warranty_type ?? 'none'),
    warrantyDuration: Number(row.warranty_duration ?? 0),
    warrantyTerms: String(row.warranty_terms ?? ''),
    customerInputRequired: row.customer_input_required === 1,
    customerInputLabel: String(row.customer_input_label ?? ''),
    customerInputPlaceholder: String(row.customer_input_placeholder ?? ''),
    inStock: computeProductInStock(row),
    variants,
  };
}

/**
 * Lấy danh sách danh mục đang bật kèm số lượng sản phẩm chưa ẩn, dùng chung cho Web và Telegram.
 */
export async function listPublicCategories(db: D1Database): Promise<PublicCategory[]> {
  const res = await db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description, c.logo_url, c.sort_order,
              (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.sale_status != 'archived') AS product_count
       FROM categories c
       WHERE c.is_active = 1
       ORDER BY c.sort_order ASC, c.name ASC`,
    )
    .all();

  return res.results.map((row) => ({
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    description: String(row.description ?? ''),
    logoUrl: String(row.logo_url ?? ''),
    sortOrder: Number(row.sort_order ?? 0),
    productCount: Number(row.product_count ?? 0),
  }));
}

/**
 * Lấy thông tin một danh mục công khai đang bật theo ID kèm số lượng sản phẩm chưa ẩn.
 */
export async function getPublicCategoryById(
  db: D1Database,
  id: string,
): Promise<PublicCategory | null> {
  const row = await db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description, c.logo_url, c.sort_order,
              (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.sale_status != 'archived') AS product_count
       FROM categories c
       WHERE c.id = ?1 AND c.is_active = 1`,
    )
    .bind(id)
    .first();

  if (!row) {
    return null;
  }

  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    description: String(row.description ?? ''),
    logoUrl: String(row.logo_url ?? ''),
    sortOrder: Number(row.sort_order ?? 0),
    productCount: Number(row.product_count ?? 0),
  };
}

/**
 * Lấy danh sách sản phẩm công khai (không lộ giá vốn, số tồn kho hay tên NCC) kèm biến thể.
 */
export async function listPublicProducts(
  db: D1Database,
  filters?: { categorySlug?: string; categoryId?: string; q?: string },
): Promise<PublicProductSummary[]> {
  const clauses: string[] = [`p.sale_status != 'archived'`, `c.is_active = 1`];
  const binds: unknown[] = [];

  const categorySlug = filters?.categorySlug?.trim();
  const categoryId = filters?.categoryId?.trim();
  const q = filters?.q?.trim();

  if (categorySlug) {
    binds.push(categorySlug);
    clauses.push(`c.slug = ?${binds.length}`);
  }
  if (categoryId) {
    binds.push(categoryId);
    clauses.push(`c.id = ?${binds.length}`);
  }
  if (q) {
    const like = `%${q}%`;
    binds.push(like, like);
    clauses.push(`(p.name LIKE ?${binds.length - 1} OR p.description LIKE ?${binds.length})`);
  }

  const sql = `
    SELECT p.id, p.category_id, c.slug AS category_slug, c.name AS category_name,
           c.sort_order AS category_sort_order,
           p.slug, p.name, p.logo_url, p.fulfillment_mode, p.price_vnd,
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
    db.prepare(sql).bind(...binds).all(),
    db
      .prepare(
        `SELECT id, product_id, name, price_vnd, warranty_type, warranty_duration, warranty_terms, is_default, sort_order
         FROM product_variants
         WHERE is_active = 1
         ORDER BY product_id ASC, is_default DESC, sort_order ASC, price_vnd ASC`,
      )
      .all(),
  ]);

  const variantsByProduct = new Map<string, PublicProductVariant[]>();
  for (const v of variantsRes.results) {
    const pid = String(v.product_id);
    const list = variantsByProduct.get(pid) ?? [];
    list.push(mapPublicVariant(v));
    variantsByProduct.set(pid, list);
  }

  return res.results.map((row) =>
    mapPublicProductSummary(row, variantsByProduct.get(String(row.id)) ?? []),
  );
}

async function queryPublicProductDetail(
  db: D1Database,
  whereClause: string,
  value: string,
): Promise<PublicProductDetail | null> {
  const row = await db
    .prepare(
      `SELECT p.id, p.category_id, c.slug AS category_slug, c.name AS category_name,
              c.sort_order AS category_sort_order,
              p.slug, p.name, p.description, p.logo_url, p.fulfillment_mode, p.price_vnd,
              p.sale_status, p.warranty_type, p.warranty_duration, p.warranty_terms,
              p.customer_input_required, p.customer_input_label, p.customer_input_placeholder,
              (SELECT COUNT(*) FROM stock_items s WHERE s.product_id = p.id AND s.status = 'available') AS stock_available,
              (SELECT COUNT(*) FROM product_offers o WHERE o.product_id = p.id) AS offers_total,
              (SELECT COUNT(*) FROM product_offers o JOIN suppliers sup ON sup.id = o.supplier_id WHERE o.product_id = p.id AND o.is_active = 1 AND sup.is_active = 1 AND (o.stock_count IS NULL OR o.stock_count > 0)) AS active_offers_in_stock
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE ${whereClause} AND p.sale_status != 'archived' AND c.is_active = 1`,
    )
    .bind(value)
    .first();

  if (!row) {
    return null;
  }

  const variantsRes = await db
    .prepare(
      `SELECT id, product_id, name, price_vnd, warranty_type, warranty_duration, warranty_terms, is_default, sort_order
       FROM product_variants
       WHERE product_id = ?1 AND is_active = 1
       ORDER BY is_default DESC, sort_order ASC, price_vnd ASC`,
    )
    .bind(row.id)
    .all();

  const summary = mapPublicProductSummary(row, variantsRes.results.map(mapPublicVariant));
  return {
    ...summary,
    description: String(row.description ?? ''),
  };
}

/**
 * Lấy chi tiết một sản phẩm công khai theo slug.
 */
export function getPublicProductBySlug(
  db: D1Database,
  slug: string,
): Promise<PublicProductDetail | null> {
  return queryPublicProductDetail(db, 'p.slug = ?1', slug);
}

/**
 * Lấy chi tiết một sản phẩm công khai theo ID.
 */
export function getPublicProductById(
  db: D1Database,
  id: string,
): Promise<PublicProductDetail | null> {
  return queryPublicProductDetail(db, 'p.id = ?1', id);
}

/**
 * Tra cứu biến thể đang bật kèm sản phẩm cha để phục vụ callback Telegram gọn nhẹ (<= 64 byte).
 */
export async function getPublicVariantWithProduct(
  db: D1Database,
  variantId: string,
): Promise<{ product: PublicProductDetail; variant: PublicProductVariant } | null> {
  const row = await db
    .prepare('SELECT product_id FROM product_variants WHERE id = ?1 AND is_active = 1')
    .bind(variantId)
    .first<{ product_id: string }>();
  if (!row) {
    return null;
  }
  const product = await getPublicProductById(db, row.product_id);
  if (!product) {
    return null;
  }
  const variant = product.variants.find((item) => item.id === variantId);
  if (!variant) {
    return null;
  }
  return { product, variant };
}
