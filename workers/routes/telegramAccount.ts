import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types.ts';
import { requireAuth } from '../lib/auth.ts';
import {
  ensureTelegramWebhook,
  resolveTelegramBotConfig,
  resolveTelegramBotUsername,
} from '../services/notifications.ts';
import {
  consumeTelegramToWebToken,
  createWebToTelegramLinkToken,
  formatTelegramDisplayName,
  getSubscriberByUserId,
  previewTelegramToWebToken,
  unlinkTelegramByUserId,
  updateUserTelegramNotifications,
} from '../services/telegramLink.ts';

export const telegramAccountRoutes = new Hono<AppEnv>();

telegramAccountRoutes.use('*', requireAuth);

/** Trả trạng thái liên kết Telegram hiện tại của khách hàng đang đăng nhập. */
telegramAccountRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const [config, subscriber] = await Promise.all([
    resolveTelegramBotConfig(c.env),
    getSubscriberByUserId(c.env.DB, user.id),
  ]);

  let botUsername = config?.botUsername ?? '';
  if (config) {
    if (!botUsername) {
      botUsername = await resolveTelegramBotUsername(c.env, config.botToken);
    }
    if (c.env.APP_ORIGIN?.trim().startsWith('https://') && (config.alertsEnabled || config.shopEnabled)) {
      const hookTask = ensureTelegramWebhook(c.env, config.botToken).catch(() => undefined);
      try {
        c.executionCtx.waitUntil(hookTask);
      } catch {
        void hookTask;
      }
    }
  }

  return c.json({
    botConfigured: Boolean(config),
    botUsername,
    shopEnabled: config?.shopEnabled ?? false,
    linked: Boolean(subscriber),
    telegramUsername: subscriber?.telegram_username ?? '',
    telegramName: subscriber
      ? formatTelegramDisplayName({
          username: subscriber.telegram_username,
          firstName: subscriber.first_name,
          lastName: subscriber.last_name,
        })
      : '',
    chatId: subscriber?.chat_id ?? null,
    notifyProducts: subscriber ? subscriber.notify_products === 1 : true,
    linkedAt: subscriber?.linked_at ?? null,
  });
});

/** Tạo deep-link và mã rút gọn dùng một lần để kết nối từ Web sang Telegram. */
telegramAccountRoutes.post('/link-token', async (c) => {
  const user = c.get('user')!;
  const created = await createWebToTelegramLinkToken(c.env, user.id);
  if (!created.ok) {
    return c.json({ error: created.error }, 400);
  }
  return c.json({
    ok: true,
    deepLinkUrl: created.deepLinkUrl,
    shortCode: created.shortCode,
    botUsername: created.botUsername,
    expiresAt: created.expiresAt,
  });
});

/** Xem thông tin tài khoản Telegram đang chờ xác nhận từ luồng Telegram sang Web. */
telegramAccountRoutes.get('/link-preview', async (c) => {
  const token = c.req.query('token')?.trim() ?? '';
  const result = await previewTelegramToWebToken(c.env.DB, token);
  if (!result.ok) {
    return c.json({ error: result.error }, result.statusCode);
  }
  return c.json({ ok: true, preview: result.preview });
});

const completeLinkSchema = z.object({
  token: z.string().min(8).max(120),
});

/** Xác nhận liên kết từ luồng Telegram sang Web sau khi khách đã đăng nhập trên trình duyệt. */
telegramAccountRoutes.post('/link-complete', async (c) => {
  const user = c.get('user')!;
  const raw = await c.req.json().catch(() => null);
  const parsed = completeLinkSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid link token' }, 400);
  }
  const result = await consumeTelegramToWebToken(c.env, {
    rawToken: parsed.data.token,
    userId: user.id,
  });
  if (!result.ok) {
    return c.json({ error: result.error }, result.statusCode);
  }
  return c.json({
    ok: true,
    telegram: {
      chatId: result.chatId,
      telegramUsername: result.telegramUsername,
      telegramName: result.telegramName,
    },
  });
});

const preferencesSchema = z.object({
  notifyProducts: z.boolean(),
});

/** Bật hoặc tắt thông báo sản phẩm mới và bổ sung tồn kho trên Telegram. */
telegramAccountRoutes.patch('/preferences', async (c) => {
  const user = c.get('user')!;
  const raw = await c.req.json().catch(() => null);
  const parsed = preferencesSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid preferences payload' }, 400);
  }
  const updated = await updateUserTelegramNotifications(
    c.env.DB,
    user.id,
    parsed.data.notifyProducts,
  );
  if (!updated) {
    return c.json({ error: 'Telegram account is not linked' }, 404);
  }
  return c.json({ ok: true, notifyProducts: parsed.data.notifyProducts });
});

/** Ngắt kết nối Telegram khỏi tài khoản Web hiện tại. */
telegramAccountRoutes.delete('/link', async (c) => {
  const user = c.get('user')!;
  await unlinkTelegramByUserId(c.env, user.id, user.role);
  return c.json({ ok: true });
});
