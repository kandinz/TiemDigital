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

adminSupplierRoutes.get('/', async (c) => {
  const [analytics, rawSuppliers] = await Promise.all([
    getSupplierWarrantyAnalytics(c.env.DB),
    c.env.DB.prepare(
      `SELECT id, code, name, adapter_key, capability_group, base_url,
              api_key_encrypted IS NOT NULL AS has_api_key,
              balance_vnd, low_balance_threshold_vnd, retry_on_timeout, is_active, last_synced_at
       FROM suppliers
       ORDER BY name ASC`,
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
  lowBalanceThresholdVnd: z.number().int().min(0).default(200_000),
  retryOnTimeout: z.boolean().default(false),
  isActive: z.boolean().default(true),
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
  const encryptedKey = d.apiKey ? await encryptSecret(d.apiKey.trim(), c.env.DELIVERY_KEY) : null;

  await c.env.DB.prepare(
    `INSERT INTO suppliers (
      id, code, name, adapter_key, capability_group, base_url, api_key_encrypted,
      balance_vnd, low_balance_threshold_vnd, retry_on_timeout, is_active, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, ?11, ?11)`,
  )
    .bind(
      id,
      d.code.trim().toLowerCase(),
      d.name.trim(),
      d.adapterKey.trim(),
      d.capabilityGroup,
      d.baseUrl.trim(),
      encryptedKey,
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

adminSupplierRoutes.put('/:id', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = supplierSchema.partial().safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid supplier update' }, 400);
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
         base_url = COALESCE(?2, base_url),
         low_balance_threshold_vnd = COALESCE(?3, low_balance_threshold_vnd),
         retry_on_timeout = COALESCE(?4, retry_on_timeout),
         is_active = COALESCE(?5, is_active),
         updated_at = ?6
     WHERE id = ?7`,
  )
    .bind(
      d.name ?? null,
      d.baseUrl ?? null,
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
    metadata: { updatedKey: Boolean(d.apiKey) },
    nowMs,
  });

  return c.json({ ok: true });
});

adminSupplierRoutes.post('/sync-now', async (c) => {
  const usdVndRate = await getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500);
  const suppliers = await c.env.DB.prepare(
    'SELECT id, adapter_key, base_url, api_key_encrypted FROM suppliers WHERE is_active = 1',
  ).all<{ id: string; adapter_key: string; base_url: string; api_key_encrypted: string | null }>();

  let syncedBalances = 0;
  const nowMs = Date.now();
  for (const sup of suppliers.results) {
    const adapter = getSupplierAdapter(sup.adapter_key);
    if (!adapter) continue;
    const apiKey = sup.api_key_encrypted
      ? await decryptSecret(sup.api_key_encrypted, c.env.DELIVERY_KEY)
      : '';
    const bal = await adapter.getBalance({ baseUrl: sup.base_url, apiKey, usdVndRate });
    if (bal.ok && Number.isFinite(bal.balanceVnd) && bal.balanceVnd < Number.MAX_SAFE_INTEGER) {
      await c.env.DB.prepare('UPDATE suppliers SET balance_vnd = ?1, last_synced_at = ?2, updated_at = ?2 WHERE id = ?3')
        .bind(bal.balanceVnd, nowMs, sup.id)
        .run();
      syncedBalances += 1;
    }
  }

  const priceSummary = await syncActiveSupplierPrices(c.env, nowMs);
  return c.json({ ok: true, syncedBalances, ...priceSummary });
});

adminSupplierRoutes.get('/:id/catalog', async (c) => {
  const id = c.req.param('id');
  const sup = await c.env.DB.prepare(
    'SELECT id, code, name, adapter_key, base_url, api_key_encrypted FROM suppliers WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: string;
      code: string;
      name: string;
      adapter_key: string;
      base_url: string;
      api_key_encrypted: string | null;
    }>();
  if (!sup) {
    return c.json({ error: 'Supplier not found' }, 404);
  }
  const adapter = getSupplierAdapter(sup.adapter_key);
  if (!adapter || !adapter.listCatalog) {
    return c.json({ error: `Adapter ${sup.adapter_key} does not expose catalog listing` }, 501);
  }
  const usdVndRate = await getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500);
  const apiKey = sup.api_key_encrypted
    ? await decryptSecret(sup.api_key_encrypted, c.env.DELIVERY_KEY)
    : '';
  const items = await adapter.listCatalog({ baseUrl: sup.base_url, apiKey, usdVndRate });
  return c.json({ supplier: { id: sup.id, code: sup.code, name: sup.name }, items });
});
