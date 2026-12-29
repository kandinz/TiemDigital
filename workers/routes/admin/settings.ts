import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { getSetting, setSetting } from '../../lib/settings.ts';
import { recordAuditLog } from '../../services/audit.ts';

export const adminSettingsRoutes = new Hono<AppEnv>();

const settingsUpdateSchema = z
  .object({
    defaultMarginPct: z.number().min(0).max(500),
    usdVndRate: z.number().min(1000).max(100_000),
    idrVndRate: z.number().min(0.1).max(100),
    minTopupVnd: z.number().int().min(1000).max(10_000_000),
    maxTopupVnd: z.number().int().min(1000).max(100_000_000),
  })
  .refine((data) => data.maxTopupVnd >= data.minTopupVnd, {
    message: 'maxTopupVnd must be greater than or equal to minTopupVnd',
    path: ['maxTopupVnd'],
  });

adminSettingsRoutes.get('/', async (c) => {
  const [defaultMarginPct, usdVndRate, idrVndRate, minTopupVnd, maxTopupVnd] = await Promise.all([
    getSetting<number>(c.env.DB, 'pricing.default_margin_pct', 15),
    getSetting<number>(c.env.DB, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(c.env.DB, 'pricing.idr_vnd_rate', 1.65),
    getSetting<number>(c.env.DB, 'wallet.min_topup_vnd', 10_000),
    getSetting<number>(c.env.DB, 'wallet.max_topup_vnd', 5_000_000),
  ]);

  return c.json({
    settings: {
      defaultMarginPct,
      usdVndRate,
      idrVndRate,
      minTopupVnd,
      maxTopupVnd,
    },
  });
});

adminSettingsRoutes.put('/', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = settingsUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid settings payload', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const nowMs = Date.now();

  await Promise.all([
    setSetting(c.env.DB, 'pricing.default_margin_pct', d.defaultMarginPct, admin.id, nowMs),
    setSetting(c.env.DB, 'pricing.usd_vnd_rate', d.usdVndRate, admin.id, nowMs),
    setSetting(c.env.DB, 'pricing.idr_vnd_rate', d.idrVndRate, admin.id, nowMs),
    setSetting(c.env.DB, 'wallet.min_topup_vnd', d.minTopupVnd, admin.id, nowMs),
    setSetting(c.env.DB, 'wallet.max_topup_vnd', d.maxTopupVnd, admin.id, nowMs),
  ]);

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'system_settings_updated',
    entityType: 'system_settings',
    entityId: null,
    metadata: d,
    nowMs,
  });

  return c.json({ ok: true, settings: d });
});
