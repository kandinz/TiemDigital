import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { getSetting, setSetting } from '../../lib/settings.ts';
import { recordAuditLog } from '../../services/audit.ts';

export const adminSettingsRoutes = new Hono<AppEnv>();

const TELEGRAM_HANDLE_PATTERN = /^@([A-Za-z0-9_]{3,64})$/;

/** Kiểm tra và chuẩn hóa đường dẫn kênh hỗ trợ (chỉ chấp nhận http/https hoặc @handle cho Telegram). */
function normalizeSupportUrl(
  raw: string,
  kind: 'zalo' | 'telegram' | 'messenger',
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  if (kind === 'telegram') {
    const handleMatch = TELEGRAM_HANDLE_PATTERN.exec(trimmed);
    if (handleMatch) {
      return `https://t.me/${handleMatch[1]}`;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const settingsUpdateSchema = z
  .object({
    defaultMarginPct: z.number().min(0).max(500),
    usdVndRate: z.number().min(1000).max(100_000),
    idrVndRate: z.number().min(0.1).max(100),
    minTopupVnd: z.number().int().min(1000).max(10_000_000),
    maxTopupVnd: z.number().int().min(1000).max(100_000_000),
    supportZaloUrl: z.string().max(300).optional(),
    supportTelegramUrl: z.string().max(300).optional(),
    supportMessengerUrl: z.string().max(300).optional(),
  })
  .refine((data) => data.maxTopupVnd >= data.minTopupVnd, {
    message: 'maxTopupVnd must be greater than or equal to minTopupVnd',
    path: ['maxTopupVnd'],
  });

async function readSettings(db: D1Database) {
  const [
    defaultMarginPct,
    usdVndRate,
    idrVndRate,
    minTopupVnd,
    maxTopupVnd,
    supportZaloUrl,
    supportTelegramUrl,
    supportMessengerUrl,
  ] = await Promise.all([
    getSetting<number>(db, 'pricing.default_margin_pct', 15),
    getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(db, 'pricing.idr_vnd_rate', 1.65),
    getSetting<number>(db, 'wallet.min_topup_vnd', 10_000),
    getSetting<number>(db, 'wallet.max_topup_vnd', 5_000_000),
    getSetting<string>(db, 'support.zalo_url', ''),
    getSetting<string>(db, 'support.telegram_url', ''),
    getSetting<string>(db, 'support.messenger_url', ''),
  ]);

  return {
    defaultMarginPct,
    usdVndRate,
    idrVndRate,
    minTopupVnd,
    maxTopupVnd,
    supportZaloUrl,
    supportTelegramUrl,
    supportMessengerUrl,
  };
}

adminSettingsRoutes.get('/', async (c) => {
  const settings = await readSettings(c.env.DB);
  return c.json({ settings });
});

adminSettingsRoutes.put('/', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = settingsUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid settings payload', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;

  const updates: Array<{ key: string; value: unknown }> = [];
  if (d.supportZaloUrl !== undefined) {
    const normalized = normalizeSupportUrl(d.supportZaloUrl, 'zalo');
    if (normalized === null) {
      return c.json({ error: 'Invalid Zalo support URL' }, 400);
    }
    updates.push({ key: 'support.zalo_url', value: normalized });
  }
  if (d.supportTelegramUrl !== undefined) {
    const normalized = normalizeSupportUrl(d.supportTelegramUrl, 'telegram');
    if (normalized === null) {
      return c.json({ error: 'Invalid Telegram support URL or handle' }, 400);
    }
    updates.push({ key: 'support.telegram_url', value: normalized });
  }
  if (d.supportMessengerUrl !== undefined) {
    const normalized = normalizeSupportUrl(d.supportMessengerUrl, 'messenger');
    if (normalized === null) {
      return c.json({ error: 'Invalid Messenger support URL' }, 400);
    }
    updates.push({ key: 'support.messenger_url', value: normalized });
  }

  const nowMs = Date.now();
  await Promise.all([
    setSetting(c.env.DB, 'pricing.default_margin_pct', d.defaultMarginPct, admin.id, nowMs),
    setSetting(c.env.DB, 'pricing.usd_vnd_rate', d.usdVndRate, admin.id, nowMs),
    setSetting(c.env.DB, 'pricing.idr_vnd_rate', d.idrVndRate, admin.id, nowMs),
    setSetting(c.env.DB, 'wallet.min_topup_vnd', d.minTopupVnd, admin.id, nowMs),
    setSetting(c.env.DB, 'wallet.max_topup_vnd', d.maxTopupVnd, admin.id, nowMs),
    ...updates.map((u) => setSetting(c.env.DB, u.key, u.value, admin.id, nowMs)),
  ]);

  const settings = await readSettings(c.env.DB);
  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'system_settings_updated',
    entityType: 'system_settings',
    entityId: null,
    metadata: settings,
    nowMs,
  });

  return c.json({ ok: true, settings });
});
