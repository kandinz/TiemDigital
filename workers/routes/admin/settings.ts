import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, Env } from '../../types.ts';
import {
  deleteSetting,
  getEncryptedSetting,
  getSetting,
  setEncryptedSetting,
  setSetting,
} from '../../lib/settings.ts';
import { recordAuditLog } from '../../services/audit.ts';
import {
  TELEGRAM_WEBHOOK_STATE_KEY,
  deleteTelegramWebhook,
  detectTelegramChats,
  ensureTelegramWebhook,
  fetchTelegramBotInfo,
  formatTelegramTestMessage,
  sendTelegramMessage,
} from '../../services/notifications.ts';

export const adminSettingsRoutes = new Hono<AppEnv>();

const TELEGRAM_HANDLE_PATTERN = /^@([A-Za-z0-9_]{3,64})$/;
const TELEGRAM_BOT_TOKEN_PATTERN = /^\d{5,20}:[A-Za-z0-9_-]{20,}$/;
const TELEGRAM_CHAT_ID_PATTERN = /^(-?\d{5,20}|@[A-Za-z0-9_]{5,64})$/;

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
    telegramAlertsEnabled: z.boolean().optional(),
    telegramShopEnabled: z.boolean().optional(),
    telegramBroadcastEnabled: z.boolean().optional(),
    telegramBroadcastChannelId: z.string().max(80).optional(),
    telegramBotToken: z.string().max(200).optional(),
    telegramChatId: z.string().max(80).optional(),
    clearTelegramBotToken: z.boolean().optional(),
  })
  .refine((data) => data.maxTopupVnd >= data.minTopupVnd, {
    message: 'maxTopupVnd must be greater than or equal to minTopupVnd',
    path: ['maxTopupVnd'],
  });

async function readSettings(db: D1Database, env: Env) {
  const [
    defaultMarginPct,
    usdVndRate,
    idrVndRate,
    minTopupVnd,
    maxTopupVnd,
    supportZaloUrl,
    supportTelegramUrl,
    supportMessengerUrl,
    telegramAlertsEnabled,
    telegramShopEnabled,
    telegramBroadcastEnabled,
    telegramBroadcastChannelId,
    dbTelegramToken,
    dbTelegramChatId,
    telegramBotUsername,
    subStatsRow,
  ] = await Promise.all([
    getSetting<number>(db, 'pricing.default_margin_pct', 15),
    getSetting<number>(db, 'pricing.usd_vnd_rate', 25_500),
    getSetting<number>(db, 'pricing.idr_vnd_rate', 1.65),
    getSetting<number>(db, 'wallet.min_topup_vnd', 10_000),
    getSetting<number>(db, 'wallet.max_topup_vnd', 5_000_000),
    getSetting<string>(db, 'support.zalo_url', ''),
    getSetting<string>(db, 'support.telegram_url', ''),
    getSetting<string>(db, 'support.messenger_url', ''),
    getSetting<boolean>(db, 'alerts.telegram_enabled', true),
    getSetting<boolean>(db, 'telegram.shop_enabled', true),
    getSetting<boolean>(db, 'telegram.broadcast_enabled', true),
    getSetting<string>(db, 'telegram.broadcast_channel_id', ''),
    getEncryptedSetting(db, 'alerts.telegram_bot_token', env.DELIVERY_KEY),
    getSetting<string>(db, 'alerts.telegram_chat_id', ''),
    getSetting<string>(db, 'alerts.telegram_bot_username', ''),
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN is_blocked = 0 THEN 1 ELSE 0 END) AS active_subscribers,
           SUM(CASE WHEN user_id IS NOT NULL THEN 1 ELSE 0 END) AS linked_users
         FROM telegram_subscribers`,
      )
      .first<{ active_subscribers: number | null; linked_users: number | null }>(),
  ]);

  const envToken = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const tokenSource: 'db' | 'env' | 'none' = dbTelegramToken ? 'db' : envToken ? 'env' : 'none';
  const effectiveChatId = (dbTelegramChatId || env.TELEGRAM_ADMIN_CHAT_ID || '').trim();

  return {
    defaultMarginPct,
    usdVndRate,
    idrVndRate,
    minTopupVnd,
    maxTopupVnd,
    supportZaloUrl,
    supportTelegramUrl,
    supportMessengerUrl,
    telegramAlertsEnabled,
    telegramShopEnabled,
    telegramBroadcastEnabled,
    telegramBroadcastChannelId,
    telegramChatId: effectiveChatId,
    telegramHasBotToken: tokenSource !== 'none',
    telegramBotUsername,
    telegramTokenSource: tokenSource,
    telegramSubscriberCount: Number(subStatsRow?.active_subscribers ?? 0),
    telegramLinkedCount: Number(subStatsRow?.linked_users ?? 0),
  };
}

async function resolveInputOrSavedBotToken(env: Env, inputToken?: string): Promise<string> {
  const trimmed = (inputToken ?? '').trim();
  if (trimmed) {
    return trimmed;
  }
  const dbToken = await getEncryptedSetting(env.DB, 'alerts.telegram_bot_token', env.DELIVERY_KEY);
  return (dbToken || env.TELEGRAM_BOT_TOKEN || '').trim();
}

adminSettingsRoutes.get('/', async (c) => {
  const settings = await readSettings(c.env.DB, c.env);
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

  const plainUpdates: Array<{ key: string; value: unknown }> = [];
  if (d.supportZaloUrl !== undefined) {
    const normalized = normalizeSupportUrl(d.supportZaloUrl, 'zalo');
    if (normalized === null) {
      return c.json({ error: 'Invalid Zalo support URL' }, 400);
    }
    plainUpdates.push({ key: 'support.zalo_url', value: normalized });
  }
  if (d.supportTelegramUrl !== undefined) {
    const normalized = normalizeSupportUrl(d.supportTelegramUrl, 'telegram');
    if (normalized === null) {
      return c.json({ error: 'Invalid Telegram support URL or handle' }, 400);
    }
    plainUpdates.push({ key: 'support.telegram_url', value: normalized });
  }
  if (d.supportMessengerUrl !== undefined) {
    const normalized = normalizeSupportUrl(d.supportMessengerUrl, 'messenger');
    if (normalized === null) {
      return c.json({ error: 'Invalid Messenger support URL' }, 400);
    }
    plainUpdates.push({ key: 'support.messenger_url', value: normalized });
  }
  if (d.telegramAlertsEnabled !== undefined) {
    plainUpdates.push({ key: 'alerts.telegram_enabled', value: d.telegramAlertsEnabled });
  }
  if (d.telegramShopEnabled !== undefined) {
    plainUpdates.push({ key: 'telegram.shop_enabled', value: d.telegramShopEnabled });
  }
  if (d.telegramBroadcastEnabled !== undefined) {
    plainUpdates.push({ key: 'telegram.broadcast_enabled', value: d.telegramBroadcastEnabled });
  }
  if (d.telegramBroadcastChannelId !== undefined) {
    const cleanChannelId = d.telegramBroadcastChannelId.trim();
    if (cleanChannelId && !TELEGRAM_CHAT_ID_PATTERN.test(cleanChannelId)) {
      return c.json({ error: 'Invalid Telegram broadcast channel ID format' }, 400);
    }
    plainUpdates.push({ key: 'telegram.broadcast_channel_id', value: cleanChannelId });
  }
  if (d.telegramChatId !== undefined) {
    const cleanChatId = d.telegramChatId.trim();
    if (cleanChatId && !TELEGRAM_CHAT_ID_PATTERN.test(cleanChatId)) {
      return c.json({ error: 'Invalid Telegram Chat ID format' }, 400);
    }
    plainUpdates.push({ key: 'alerts.telegram_chat_id', value: cleanChatId });
  }

  const trimmedToken = d.telegramBotToken?.trim() ?? '';
  if (trimmedToken && !TELEGRAM_BOT_TOKEN_PATTERN.test(trimmedToken)) {
    return c.json({ error: 'Invalid Telegram bot token format' }, 400);
  }

  const [currentAlertsEnabled, currentShopEnabled] = await Promise.all([
    getSetting<boolean>(c.env.DB, 'alerts.telegram_enabled', true),
    getSetting<boolean>(c.env.DB, 'telegram.shop_enabled', true),
  ]);
  const nextAlertsEnabled = d.telegramAlertsEnabled ?? currentAlertsEnabled;
  const nextShopEnabled = d.telegramShopEnabled ?? currentShopEnabled;
  const shouldDisableWebhook =
    Boolean(d.clearTelegramBotToken) || (!nextAlertsEnabled && !nextShopEnabled);
  const previousToken = shouldDisableWebhook ? await resolveInputOrSavedBotToken(c.env) : '';

  const nowMs = Date.now();
  const tasks: Promise<unknown>[] = [
    setSetting(c.env.DB, 'pricing.default_margin_pct', d.defaultMarginPct, admin.id, nowMs),
    setSetting(c.env.DB, 'pricing.usd_vnd_rate', d.usdVndRate, admin.id, nowMs),
    setSetting(c.env.DB, 'pricing.idr_vnd_rate', d.idrVndRate, admin.id, nowMs),
    setSetting(c.env.DB, 'wallet.min_topup_vnd', d.minTopupVnd, admin.id, nowMs),
    setSetting(c.env.DB, 'wallet.max_topup_vnd', d.maxTopupVnd, admin.id, nowMs),
    ...plainUpdates.map((u) => setSetting(c.env.DB, u.key, u.value, admin.id, nowMs)),
  ];

  if (d.clearTelegramBotToken) {
    tasks.push(deleteSetting(c.env.DB, 'alerts.telegram_bot_token'));
    tasks.push(setSetting(c.env.DB, 'alerts.telegram_bot_username', '', admin.id, nowMs));
  } else if (trimmedToken) {
    const botInfo = await fetchTelegramBotInfo(trimmedToken).catch(() => ({ ok: false, username: '' }));
    tasks.push(
      setEncryptedSetting(c.env.DB, 'alerts.telegram_bot_token', trimmedToken, c.env.DELIVERY_KEY, admin.id, nowMs),
    );
    tasks.push(
      setSetting(
        c.env.DB,
        'alerts.telegram_bot_username',
        botInfo.ok ? (botInfo.username ?? '') : '',
        admin.id,
        nowMs,
      ),
    );
  }

  await Promise.all(tasks);

  const settings = await readSettings(c.env.DB, c.env);
  try {
    if (shouldDisableWebhook) {
      if (previousToken) {
        await deleteTelegramWebhook(previousToken);
      }
      await deleteSetting(c.env.DB, TELEGRAM_WEBHOOK_STATE_KEY);
    } else if ((settings.telegramAlertsEnabled || settings.telegramShopEnabled) && settings.telegramHasBotToken) {
      const effectiveToken = await resolveInputOrSavedBotToken(c.env);
      if (effectiveToken) {
        await ensureTelegramWebhook(c.env, effectiveToken, Boolean(trimmedToken));
      }
    }
  } catch (error) {
    console.warn('Telegram webhook sync failed during settings save', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'system_settings_updated',
    entityType: 'system_settings',
    entityId: null,
    metadata: {
      ...settings,
      telegramBotTokenChanged: Boolean(trimmedToken) || Boolean(d.clearTelegramBotToken),
    },
    nowMs,
  });

  return c.json({ ok: true, settings });
});

const detectChatSchema = z.object({
  botToken: z.string().max(200).optional(),
});

adminSettingsRoutes.post('/telegram/detect-chat', async (c) => {
  const raw = await c.req.json().catch(() => ({}));
  const parsed = detectChatSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload' }, 400);
  }
  const token = await resolveInputOrSavedBotToken(c.env, parsed.data.botToken);
  if (!token) {
    return c.json({ error: 'Telegram bot token is not configured' }, 400);
  }

  const botInfo = await fetchTelegramBotInfo(token);
  if (!botInfo.ok) {
    return c.json({ error: botInfo.error ?? 'Failed to verify Telegram bot token' }, 400);
  }
  const detected = await detectTelegramChats(token, c.env);
  if (!detected.ok) {
    return c.json({ error: detected.error ?? 'Failed to read Telegram updates' }, 400);
  }

  return c.json({
    ok: true,
    botUsername: botInfo.username ?? '',
    chats: detected.chats,
  });
});

const testTelegramSchema = z.object({
  botToken: z.string().max(200).optional(),
  chatId: z.string().max(80).optional(),
});

adminSettingsRoutes.post('/telegram/test', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json().catch(() => ({}));
  const parsed = testTelegramSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload' }, 400);
  }

  const token = await resolveInputOrSavedBotToken(c.env, parsed.data.botToken);
  if (!token) {
    return c.json({ error: 'Telegram bot token is not configured' }, 400);
  }

  const dbChatId = await getSetting<string>(c.env.DB, 'alerts.telegram_chat_id', '');
  const chatId = (parsed.data.chatId?.trim() || dbChatId || c.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  if (!chatId) {
    return c.json({ error: 'Telegram Chat ID is required' }, 400);
  }
  if (!TELEGRAM_CHAT_ID_PATTERN.test(chatId)) {
    return c.json({ error: 'Invalid Telegram Chat ID format' }, 400);
  }

  const botInfo = await fetchTelegramBotInfo(token);
  if (!botInfo.ok) {
    return c.json({ error: botInfo.error ?? 'Invalid Telegram bot token' }, 400);
  }

  try {
    await ensureTelegramWebhook(c.env, token, true);
  } catch (error) {
    console.warn('Telegram webhook registration failed during test', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const testMessage = formatTelegramTestMessage(c.env.APP_ORIGIN);
  const sent = await sendTelegramMessage(token, chatId, testMessage.text, {
    parseMode: 'HTML',
    replyMarkup: testMessage.replyMarkup,
  });
  if (!sent.ok) {
    return c.json({ error: sent.error ?? 'Failed to send Telegram test message' }, 400);
  }

  const nowMs = Date.now();
  const hasProvidedToken = Boolean(parsed.data.botToken?.trim());
  if (!hasProvidedToken && botInfo.username) {
    await setSetting(c.env.DB, 'alerts.telegram_bot_username', botInfo.username, admin.id, nowMs);
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'telegram_alert_tested',
    entityType: 'system_settings',
    entityId: null,
    metadata: { chatId, botUsername: botInfo.username ?? '' },
    nowMs,
  });

  return c.json({ ok: true, botUsername: botInfo.username ?? '' });
});
