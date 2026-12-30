import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { decryptSecret, encryptSecret } from '../../lib/crypto.ts';
import { createId } from '../../lib/ids.ts';
import { getSetting } from '../../lib/settings.ts';
import { getSupplierAdapter, listRegisteredAdapters } from '../../suppliers/registry.ts';
import { recordAuditLog } from '../../services/audit.ts';
import { syncActiveSupplierPrices } from '../../services/suppliers.ts';
import { getSupplierWarrantyAnalytics } from '../../services/tickets.ts';

export const adminSupplierRoutes = new Hono<AppEnv>();

const supplierSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  adapterKey: z.string().min(2).max(60),
  capabilityGroup: z.enum([
    'key_and_lookup',
    'key_no_lookup',
    'no_key_with_lookup',
    'no_key_no_lookup',
  ]),
  baseUrl: z.string().default(''),
  apiKey: z.string().optional(),
  botUrl: z.string().max(160).nullable().optional(),
  badgeColor: z.string().max(32).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  lowBalanceThresholdVnd: z.number().int().min(0).default(200_000),
  retryOnTimeout: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

const bulkImportSchema = z.object({
  suppliers: z.array(supplierSchema).min(1).max(100),
});

adminSupplierRoutes.get('/', async (c) => {
  const [analytics, rawSuppliers] = await Promise.all([
    getSupplierWarrantyAnalytics(c.env.DB),
    c.env.DB.prepare(
      `SELECT id, code, name, adapter_key, capability_group, base_url,
              api_key_encrypted IS NOT NULL AS has_api_key,
              bot_url, badge_color, sort_order,
              balance_vnd, low_balance_threshold_vnd, retry_on_timeout, is_active, last_synced_at
       FROM suppliers
       ORDER BY sort_order ASC, name ASC`,
    ).all(),
  ]);

  const analyticsMap = new Map(analytics.map((a) => [a.supplierId, a]));

  return c.json({
    registeredAdapters: listRegisteredAdapters(),
    suppliers: rawSuppliers.results.map((s) => {
      const stats = analyticsMap.get(String(s.id));
      return {
        id: s.id,
        code: s.code,
        name: s.name,
        adapterKey: s.adapter_key,
        capabilityGroup: s.capability_group,
        baseUrl: s.base_url,
        hasApiKey: s.has_api_key === 1,
        botUrl: s.bot_url ?? null,
        badgeColor: s.badge_color ?? null,
        sortOrder: Number(s.sort_order ?? 0),
        balanceVnd: s.balance_vnd,
        lowBalanceThresholdVnd: s.low_balance_threshold_vnd,
        retryOnTimeout: s.retry_on_timeout === 1,
        isActive: s.is_active === 1,
        lastSyncedAt: s.last_synced_at,
        totalDelivered: stats?.totalDelivered ?? 0,
        warrantyClaims: stats?.warrantyClaims ?? 0,
        defectRatePct: stats?.defectRatePct ?? 0,
        warrantyCreditVnd: stats?.warrantyCreditVnd ?? 0,
        recoveredVnd: stats?.recoveredVnd ?? 0,
        netWarrantyCostVnd: stats?.netWarrantyCostVnd ?? 0,
      };
    }),
  });
});

adminSupplierRoutes.get('/purchases', async (c) => {
  const status = c.req.query('status')?.trim();
  const supplierId = c.req.query('supplierId')?.trim();
  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (status) {
    binds.push(status);
    clauses.push(`p.status = ?${binds.length}`);
  }
  if (supplierId) {
    binds.push(supplierId);
    clauses.push(`p.supplier_id = ?${binds.length}`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await c.env.DB.prepare(
    `SELECT p.*, s.code AS supplier_code, s.name AS supplier_name, o.order_code
     FROM supplier_purchases p
     JOIN suppliers s ON s.id = p.supplier_id
     LEFT JOIN orders o ON o.id = p.order_id
     ${where}
     ORDER BY p.created_at DESC
     LIMIT 150`,
  )
    .bind(...binds)
    .all();

  return c.json({
    purchases: rows.results.map((r) => ({
      id: r.id,
      orderId: r.order_id,
      orderCode: r.order_code ?? null,
      orderItemId: r.order_item_id,
      supplierId: r.supplier_id,
      supplierCode: r.supplier_code,
      supplierName: r.supplier_name,
      purchaseKey: r.purchase_key,
      externalProductId: r.external_product_id,
      quantityRequested: Number(r.quantity_requested ?? 0),
      quantityDelivered: Number(r.quantity_delivered ?? 0),
      unitCostVnd: Number(r.unit_cost_vnd ?? 0),
      totalCostVnd: Number(r.total_cost_vnd ?? 0),
      supplierOrderId: r.supplier_order_id ?? null,
      status: r.status,
      retryCount: Number(r.retry_count ?? 0),
      nextPollAt: r.next_poll_at ?? null,
      lastError: r.last_error ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

adminSupplierRoutes.post('/', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = supplierSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid supplier payload', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const id = createId('sup');
  const nowMs = Date.now();
  const encryptedKey = d.apiKey?.trim() ? await encryptSecret(d.apiKey.trim(), c.env.DELIVERY_KEY) : null;

  await c.env.DB.prepare(
    `INSERT INTO suppliers (
      id, code, name, adapter_key, capability_group, base_url, api_key_encrypted,
      bot_url, badge_color, sort_order,
      balance_vnd, low_balance_threshold_vnd, retry_on_timeout, is_active, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, ?14, ?14)`,
  )
    .bind(
      id,
      d.code.trim().toLowerCase(),
      d.name.trim(),
      d.adapterKey.trim(),
      d.capabilityGroup,
      d.baseUrl.trim(),
      encryptedKey,
      d.botUrl?.trim() || null,
      d.badgeColor?.trim() || null,
      d.sortOrder,
      d.lowBalanceThresholdVnd,
      d.retryOnTimeout ? 1 : 0,
      d.isActive ? 1 : 0,
      nowMs,
    )
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'supplier_created',
    entityType: 'supplier',
    entityId: id,
    metadata: { code: d.code, capabilityGroup: d.capabilityGroup },
    nowMs,
  });

  return c.json({ ok: true, id }, 201);
});

adminSupplierRoutes.post('/bulk', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = bulkImportSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid bulk supplier payload', issues: parsed.error.issues }, 400);
  }

  const nowMs = Date.now();
  let created = 0;
  let updated = 0;

  for (const item of parsed.data.suppliers) {
    const code = item.code.trim().toLowerCase();
    const existing = await c.env.DB.prepare('SELECT id FROM suppliers WHERE code = ?1')
      .bind(code)
      .first<{ id: string }>();
    const encryptedKey = item.apiKey?.trim()
      ? await encryptSecret(item.apiKey.trim(), c.env.DELIVERY_KEY)
      : null;

    if (existing) {
      updated += 1;
      await c.env.DB.prepare(
        `UPDATE suppliers
         SET name = ?1,
             adapter_key = ?2,
             capability_group = ?3,
             base_url = ?4,
             api_key_encrypted = COALESCE(?5, api_key_encrypted),
             bot_url = ?6,
             badge_color = ?7,
             sort_order = ?8,
             low_balance_threshold_vnd = ?9,
             retry_on_timeout = ?10,
             is_active = ?11,
             updated_at = ?12
         WHERE id = ?13`,
      )
        .bind(
          item.name.trim(),
          item.adapterKey.trim(),
          item.capabilityGroup,
          item.baseUrl.trim().replace(/\/+$/, ''),
          encryptedKey,
          item.botUrl?.trim() || null,
          item.badgeColor?.trim() || null,
          item.sortOrder,
          item.lowBalanceThresholdVnd,
          item.retryOnTimeout ? 1 : 0,
          item.isActive ? 1 : 0,
          nowMs,
          existing.id,
        )
        .run();
    } else {
      created += 1;
      const newId = `sup_${code.replace(/[^a-z0-9_]/g, '_')}`;
      await c.env.DB.prepare(
        `INSERT INTO suppliers (
          id, code, name, adapter_key, capability_group, base_url, api_key_encrypted,
          bot_url, badge_color, sort_order,
          balance_vnd, low_balance_threshold_vnd, retry_on_timeout, is_active, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, ?14, ?14)`,
      )
        .bind(
          newId,
          code,
          item.name.trim(),
          item.adapterKey.trim(),
          item.capabilityGroup,
          item.baseUrl.trim().replace(/\/+$/, ''),
          encryptedKey,
          item.botUrl?.trim() || null,
          item.badgeColor?.trim() || null,
          item.sortOrder,
          item.lowBalanceThresholdVnd,
          item.retryOnTimeout ? 1 : 0,
          item.isActive ? 1 : 0,
          nowMs,
        )
        .run();
    }
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'suppliers_bulk_imported',
    entityType: 'supplier',
    entityId: null,
    metadata: { count: parsed.data.suppliers.length, created, updated },
    nowMs,
  });

  return c.json({ ok: true, count: parsed.data.suppliers.length, created, updated });
});

adminSupplierRoutes.put('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = supplierSchema.partial().safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid supplier update', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const nowMs = Date.now();
  if (d.apiKey && d.apiKey.trim().length > 0) {
    const encrypted = await encryptSecret(d.apiKey.trim(), c.env.DELIVERY_KEY);
    await c.env.DB.prepare('UPDATE suppliers SET api_key_encrypted = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(encrypted, nowMs, id)
      .run();
  }
  await c.env.DB.prepare(
    `UPDATE suppliers
     SET name = COALESCE(?1, name),
         adapter_key = COALESCE(?2, adapter_key),
         capability_group = COALESCE(?3, capability_group),
         base_url = COALESCE(?4, base_url),
         bot_url = CASE WHEN ?5 = 1 THEN ?6 ELSE bot_url END,
         badge_color = CASE WHEN ?7 = 1 THEN ?8 ELSE badge_color END,
         sort_order = COALESCE(?9, sort_order),
         low_balance_threshold_vnd = COALESCE(?10, low_balance_threshold_vnd),
         retry_on_timeout = COALESCE(?11, retry_on_timeout),
         is_active = COALESCE(?12, is_active),
         updated_at = ?13
     WHERE id = ?14`,
  )
    .bind(
      d.name?.trim() ?? null,
      d.adapterKey?.trim() ?? null,
      d.capabilityGroup ?? null,
      d.baseUrl !== undefined ? d.baseUrl.trim().replace(/\/+$/, '') : null,
      d.botUrl !== undefined ? 1 : 0,
      d.botUrl?.trim() || null,
      d.badgeColor !== undefined ? 1 : 0,
      d.badgeColor?.trim() || null,
      d.sortOrder ?? null,
      d.lowBalanceThresholdVnd ?? null,
      d.retryOnTimeout === undefined ? null : d.retryOnTimeout ? 1 : 0,
      d.isActive === undefined ? null : d.isActive ? 1 : 0,
      nowMs,
      id,
    )
    .run();

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'supplier_updated',
    entityType: 'supplier',
    entityId: id,
    metadata: { updatedKey: Boolean(d.apiKey?.trim()) },
    nowMs,
  });

  return c.json({ ok: true });
});

adminSupplierRoutes.delete('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id, code FROM suppliers WHERE id = ?1')
    .bind(id)
    .first<{ id: string; code: string }>();
  if (!existing) {
    return c.json({ error: 'Supplier not found' }, 404);
  }
  const [offerRef, purchaseRef] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM product_offers WHERE supplier_id = ?1')
      .bind(id)
      .first<{ cnt: number }>(),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM supplier_purchases WHERE supplier_id = ?1')
      .bind(id)
      .first<{ cnt: number }>(),
  ]);
  if ((offerRef?.cnt ?? 0) > 0 || (purchaseRef?.cnt ?? 0) > 0) {
    return c.json(
      { error: 'Cannot delete supplier referenced by product offers or purchase history' },
      409,
    );
  }
  await c.env.DB.prepare('DELETE FROM suppliers WHERE id = ?1').bind(id).run();
  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    severity: 'warn',
    action: 'supplier_deleted',
    entityType: 'supplier',
    entityId: id,
    metadata: { code: existing.code },
    nowMs: Date.now(),
  });
  return c.json({ ok: true });
});

adminSupplierRoutes.post('/:id/sync', async (c) => {
  const id = c.req.param('id');
  const sup = await c.env.DB.prepare(
    'SELECT id, code, adapter_key, base_url, api_key_encrypted FROM suppliers WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: string;
      code: string;
      adapter_key: string;
      base_url: string;
      api_key_encrypted: string | null;
    }>();
  if (!sup) {
    return c.json({ error: 'Supplier not found' }, 404);
  }
  const adapter = getSupplierAdapter(sup.adapter_key);
  if (!adapter) {
    return c.json({ ok: false, balanceVnd: 0, error: `Adapter ${sup.adapter_key} not registered` }, 400);
  }
  const [usdVndRate, idrVndRate] = await Promise.all([
    getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(c.env.DB, 'pricing.idr_vnd_rate', 1.65),
  ]);
  const apiKey = sup.api_key_encrypted
    ? await decryptSecret(sup.api_key_encrypted, c.env.DELIVERY_KEY)
    : '';
  const bal = await adapter.getBalance({ baseUrl: sup.base_url, apiKey, usdVndRate, idrVndRate });
  const nowMs = Date.now();
  if (bal.ok && Number.isFinite(bal.balanceVnd) && bal.balanceVnd < Number.MAX_SAFE_INTEGER) {
    await c.env.DB.prepare('UPDATE suppliers SET balance_vnd = ?1, last_synced_at = ?2, updated_at = ?2 WHERE id = ?3')
      .bind(bal.balanceVnd, nowMs, sup.id)
      .run();
    return c.json({ ok: true, balanceVnd: bal.balanceVnd, lastSyncedAt: nowMs });
  }
  if (bal.ok) {
    await c.env.DB.prepare('UPDATE suppliers SET last_synced_at = ?1, updated_at = ?1 WHERE id = ?2')
      .bind(nowMs, sup.id)
      .run();
    return c.json({ ok: true, balanceVnd: 0, lastSyncedAt: nowMs, note: 'Supplier does not expose wallet balance' });
  }
  return c.json({ ok: false, balanceVnd: 0, error: bal.error ?? 'Unable to sync supplier balance' });
});

adminSupplierRoutes.post('/sync-now', async (c) => {
  const [usdVndRate, idrVndRate] = await Promise.all([
    getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(c.env.DB, 'pricing.idr_vnd_rate', 1.65),
  ]);
  const suppliers = await c.env.DB.prepare(
    'SELECT id, adapter_key, base_url, api_key_encrypted FROM suppliers WHERE is_active = 1',
  ).all<{ id: string; adapter_key: string; base_url: string; api_key_encrypted: string | null }>();

  let syncedBalances = 0;
  let failedBalances = 0;
  const nowMs = Date.now();
  for (const sup of suppliers.results) {
    const adapter = getSupplierAdapter(sup.adapter_key);
    if (!adapter) {
      failedBalances += 1;
      continue;
    }
    const apiKey = sup.api_key_encrypted
      ? await decryptSecret(sup.api_key_encrypted, c.env.DELIVERY_KEY)
      : '';
    const bal = await adapter.getBalance({ baseUrl: sup.base_url, apiKey, usdVndRate, idrVndRate });
    if (bal.ok && Number.isFinite(bal.balanceVnd) && bal.balanceVnd < Number.MAX_SAFE_INTEGER) {
      await c.env.DB.prepare('UPDATE suppliers SET balance_vnd = ?1, last_synced_at = ?2, updated_at = ?2 WHERE id = ?3')
        .bind(bal.balanceVnd, nowMs, sup.id)
        .run();
      syncedBalances += 1;
    } else if (!bal.ok) {
      failedBalances += 1;
    }
  }

  const priceSummary = await syncActiveSupplierPrices(c.env, nowMs);
  return c.json({ ok: true, syncedBalances, failedBalances, ...priceSummary });
});

adminSupplierRoutes.get('/catalog', async (c) => {
  const filterSupplierId = c.req.query('supplierId')?.trim();
  const [usdVndRate, idrVndRate, suppliersRes] = await Promise.all([
    getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(c.env.DB, 'pricing.idr_vnd_rate', 1.65),
    filterSupplierId
      ? c.env.DB.prepare(
          `SELECT id, code, name, adapter_key, base_url, api_key_encrypted, badge_color,
                  api_key_encrypted IS NOT NULL AS has_api_key
           FROM suppliers
           WHERE id = ?1`,
        )
          .bind(filterSupplierId)
          .all<{
            id: string;
            code: string;
            name: string;
            adapter_key: string;
            base_url: string;
            api_key_encrypted: string | null;
            badge_color: string | null;
            has_api_key: number;
          }>()
      : c.env.DB.prepare(
          `SELECT id, code, name, adapter_key, base_url, api_key_encrypted, badge_color,
                  api_key_encrypted IS NOT NULL AS has_api_key
           FROM suppliers
           WHERE is_active = 1 AND TRIM(base_url) != ''
           ORDER BY sort_order ASC, name ASC
           LIMIT 40`,
        ).all<{
          id: string;
          code: string;
          name: string;
          adapter_key: string;
          base_url: string;
          api_key_encrypted: string | null;
          badge_color: string | null;
          has_api_key: number;
        }>(),
  ]);

  const targetSuppliers = suppliersRes.results;
  const nowMs = Date.now();
  const settled = await Promise.allSettled(
    targetSuppliers.map(async (sup) => {
      const adapter = getSupplierAdapter(sup.adapter_key);
      if (!adapter || !adapter.listCatalog) {
        throw new Error(`Adapter ${sup.adapter_key} does not expose catalog listing`);
      }
      const apiKey = sup.api_key_encrypted
        ? await decryptSecret(sup.api_key_encrypted, c.env.DELIVERY_KEY)
        : '';
      const rawItems = await adapter.listCatalog({
        baseUrl: sup.base_url,
        apiKey,
        usdVndRate,
        idrVndRate,
        timeoutMs: 8_000,
      });
      return { sup, rawItems };
    }),
  );

  const items: Array<Record<string, unknown>> = [];
  const failedSuppliers: Array<Record<string, unknown>> = [];
  let succeededSuppliers = 0;

  settled.forEach((entry, idx) => {
    const sup = targetSuppliers[idx];
    if (entry.status === 'fulfilled') {
      succeededSuppliers += 1;
      for (const item of entry.value.rawItems) {
        const hasForeign = item.currency !== 'VND' && item.currency !== 'VNĐ';
        items.push({
          supplierId: sup.id,
          supplierCode: sup.code,
          supplierName: sup.name,
          supplierBadgeColor: sup.badge_color ?? null,
          hasApiKey: sup.has_api_key === 1,
          externalProductId: item.externalProductId,
          name: item.name,
          shortDescription: item.shortDescription ?? '',
          description: item.description ?? '',
          costVnd: item.costVnd,
          originalPrice: hasForeign
            ? item.originalPrice
            : item.originalPriceUsd ?? item.originalPrice,
          currency: hasForeign
            ? item.currency
            : item.originalPriceUsd
              ? 'USD'
              : item.currency,
          originalPriceUsd: item.originalPriceUsd ?? null,
          stockCount: item.available ? item.stockCount : 0,
          available: item.available,
          deliveryType: item.deliveryType ?? null,
        });
      }
    } else {
      failedSuppliers.push({
        supplierId: sup.id,
        supplierCode: sup.code,
        supplierName: sup.name,
        hasApiKey: sup.has_api_key === 1,
        error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason),
      });
    }
  });

  return c.json({
    usdVndRate,
    idrVndRate,
    fetchedAt: nowMs,
    totalSuppliers: targetSuppliers.length,
    succeededSuppliers,
    failedSuppliers,
    items,
  });
});

adminSupplierRoutes.get('/:id/catalog', async (c) => {
  const id = c.req.param('id');
  const sup = await c.env.DB.prepare(
    'SELECT id, code, name, adapter_key, base_url, api_key_encrypted, badge_color FROM suppliers WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: string;
      code: string;
      name: string;
      adapter_key: string;
      base_url: string;
      api_key_encrypted: string | null;
      badge_color: string | null;
    }>();
  if (!sup) {
    return c.json({ error: 'Supplier not found' }, 404);
  }
  const adapter = getSupplierAdapter(sup.adapter_key);
  if (!adapter || !adapter.listCatalog) {
    return c.json({ error: `Adapter ${sup.adapter_key} does not expose catalog listing` }, 501);
  }
  const [usdVndRate, idrVndRate] = await Promise.all([
    getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(c.env.DB, 'pricing.idr_vnd_rate', 1.65),
  ]);
  const apiKey = sup.api_key_encrypted
    ? await decryptSecret(sup.api_key_encrypted, c.env.DELIVERY_KEY)
    : '';
  const items = await adapter.listCatalog({ baseUrl: sup.base_url, apiKey, usdVndRate, idrVndRate });
  return c.json({
    usdVndRate,
    idrVndRate,
    supplier: { id: sup.id, code: sup.code, name: sup.name, badgeColor: sup.badge_color ?? null },
    items,
  });
});
