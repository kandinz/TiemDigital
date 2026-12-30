import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { createId } from '../../lib/ids.ts';
import { recordAuditLog } from '../../services/audit.ts';
import { normalizeLogoUrl } from './media.ts';

export const adminCategoryRoutes = new Hono<AppEnv>();

const categorySchema = z.object({
  slug: z.string().min(2).max(80),
  name: z.string().min(2).max(120),
  description: z.string().max(400).default(''),
  logoUrl: z.string().max(400).optional(),
  defaultMarginPct: z.number().min(0).max(500).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  isActive: z.boolean().default(true),
});

const reorderSchema = z.object({
  orderedIds: z.array(z.string().min(1)).min(1).max(200),
});

adminCategoryRoutes.get('/', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT c.*,
            (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
     FROM categories c
     ORDER BY c.sort_order ASC, c.name ASC`,
  ).all();

  return c.json({
    categories: res.results.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      name: cat.name,
      description: cat.description ?? '',
      logoUrl: String(cat.logo_url ?? ''),
      defaultMarginPct: cat.default_margin_pct,
      sortOrder: Number(cat.sort_order ?? 0),
      isActive: cat.is_active === 1,
      productCount: Number(cat.product_count ?? 0),
      createdAt: Number(cat.created_at ?? 0),
      updatedAt: Number(cat.updated_at ?? 0),
    })),
  });
});

adminCategoryRoutes.put('/reorder', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = reorderSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid reorder payload', issues: parsed.error.issues }, 400);
  }
  const { orderedIds } = parsed.data;
  if (new Set(orderedIds).size !== orderedIds.length) {
    return c.json({ error: 'Duplicate category IDs in reorder list' }, 400);
  }

  const existingRes = await c.env.DB.prepare('SELECT id FROM categories').all<{ id: string }>();
  const existingSet = new Set(existingRes.results.map((row) => row.id));
  for (const id of orderedIds) {
    if (!existingSet.has(id)) {
      return c.json({ error: `Category not found: ${id}` }, 404);
    }
  }

  const nowMs = Date.now();
  const statements = orderedIds.map((id, index) =>
    c.env.DB.prepare(
      'UPDATE categories SET sort_order = ?1, updated_at = ?2 WHERE id = ?3',
    ).bind(index + 1, nowMs, id),
  );
  await c.env.DB.batch(statements);

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'category_reordered',
    entityType: 'category',
    entityId: null,
    metadata: { orderedIds },
    nowMs,
  });

  return c.json({ ok: true });
});

adminCategoryRoutes.post('/', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = categorySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid category payload', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const cleanSlug = d.slug.trim();
  const cleanName = d.name.trim();
  const cleanLogoUrl = d.logoUrl !== undefined ? normalizeLogoUrl(d.logoUrl) : '';
  if (cleanLogoUrl === null) {
    return c.json({ error: 'Invalid logo URL' }, 400);
  }

  const dup = await c.env.DB.prepare('SELECT id FROM categories WHERE slug = ?1')
    .bind(cleanSlug)
    .first<{ id: string }>();
  if (dup) {
    return c.json({ error: 'Category slug already exists' }, 409);
  }

  let sortOrder = d.sortOrder;
  if (sortOrder === undefined) {
    const maxRow = await c.env.DB.prepare(
      'SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM categories',
    ).first<{ max_order: number }>();
    sortOrder = Number(maxRow?.max_order ?? 0) + 1;
  }

  const id = createId('cat');
  const nowMs = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO categories (id, slug, name, description, logo_url, default_margin_pct, sort_order, is_active, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
  )
    .bind(
      id,
      cleanSlug,
      cleanName,
      d.description.trim(),
      cleanLogoUrl,
      d.defaultMarginPct ?? null,
      sortOrder,
      d.isActive ? 1 : 0,
      nowMs,
    )
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'category_created',
    entityType: 'category',
    entityId: id,
    metadata: { slug: cleanSlug, name: cleanName, sortOrder },
    nowMs,
  });

  return c.json({ ok: true, id }, 201);
});

adminCategoryRoutes.put('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?1')
    .bind(id)
    .first<{ id: string }>();
  if (!existing) {
    return c.json({ error: 'Category not found' }, 404);
  }

  const raw = await c.req.json();
  const parsed = categorySchema.partial().safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid category update', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const cleanLogoUrl = d.logoUrl !== undefined ? normalizeLogoUrl(d.logoUrl) : null;
  if (d.logoUrl !== undefined && cleanLogoUrl === null) {
    return c.json({ error: 'Invalid logo URL' }, 400);
  }
  const cleanSlug = d.slug?.trim();
  if (cleanSlug) {
    const dup = await c.env.DB.prepare('SELECT id FROM categories WHERE slug = ?1 AND id != ?2')
      .bind(cleanSlug, id)
      .first<{ id: string }>();
    if (dup) {
      return c.json({ error: 'Category slug already exists' }, 409);
    }
  }

  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE categories
     SET slug = COALESCE(?1, slug),
         name = COALESCE(?2, name),
         description = COALESCE(?3, description),
         logo_url = COALESCE(?4, logo_url),
         default_margin_pct = CASE WHEN ?5 = 1 THEN ?6 ELSE default_margin_pct END,
         sort_order = COALESCE(?7, sort_order),
         is_active = COALESCE(?8, is_active),
         updated_at = ?9
     WHERE id = ?10`,
  )
    .bind(
      cleanSlug ?? null,
      d.name?.trim() ?? null,
      d.description === undefined ? null : d.description.trim(),
      cleanLogoUrl,
      d.defaultMarginPct !== undefined ? 1 : 0,
      d.defaultMarginPct ?? null,
      d.sortOrder ?? null,
      d.isActive === undefined ? null : d.isActive ? 1 : 0,
      nowMs,
      id,
    )
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'category_updated',
    entityType: 'category',
    entityId: id,
    metadata: { ...d },
    nowMs,
  });

  return c.json({ ok: true });
});

adminCategoryRoutes.delete('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id, name FROM categories WHERE id = ?1')
    .bind(id)
    .first<{ id: string; name: string }>();
  if (!existing) {
    return c.json({ error: 'Category not found' }, 404);
  }

  const countRow = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM products WHERE category_id = ?1',
  )
    .bind(id)
    .first<{ cnt: number }>();
  if (Number(countRow?.cnt ?? 0) > 0) {
    return c.json({ error: 'Cannot delete category that still contains products' }, 409);
  }

  const nowMs = Date.now();
  await c.env.DB.prepare('DELETE FROM categories WHERE id = ?1').bind(id).run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'category_deleted',
    entityType: 'category',
    entityId: id,
    metadata: { name: existing.name },
    nowMs,
  });

  return c.json({ ok: true });
});
