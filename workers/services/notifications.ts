import type { Env } from '../types.ts';
import { getEncryptedSetting, getSetting } from '../lib/settings.ts';

export type AlertTransport = (message: string, context?: Record<string, unknown>) => Promise<void>;

export interface TelegramAlertConfig {
  botToken: string;
  chatId: string;
  source: 'db' | 'env';
}

export interface DetectedTelegramChat {
  id: string;
  type: string;
  title: string;
}

let customAlertTransport: AlertTransport | null = null;

/**
 * Thay thế kênh gửi cảnh báo Telegram (chỉ dùng cho kiểm thử tự động).
 */
export function setAlertTransport(transport: AlertTransport | null): void {
  customAlertTransport = transport;
}

/**
 * Lấy cấu hình bot Telegram hiệu lực từ DB (ưu tiên) hoặc biến môi trường Worker.
 */
export async function resolveTelegramAlertConfig(env: Env): Promise<TelegramAlertConfig | null> {
  const [enabled, dbToken, dbChatId] = await Promise.all([
    getSetting<boolean>(env.DB, 'alerts.telegram_enabled', true),
    getEncryptedSetting(env.DB, 'alerts.telegram_bot_token', env.DELIVERY_KEY),
    getSetting<string>(env.DB, 'alerts.telegram_chat_id', ''),
  ]);

  if (enabled === false) {
    return null;
  }

  const botToken = (dbToken || env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (dbChatId || env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  if (!botToken || !chatId) {
    return null;
  }

  return {
    botToken,
    chatId,
    source: dbToken ? 'db' : 'env',
  };
}

/**
 * Gửi một tin nhắn văn bản qua Telegram Bot API và trả về kết quả chi tiết.
 */
export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
): Promise<{ ok: boolean; error?: string; status?: number }> {
  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;
    if (!response.ok || data?.ok === false) {
      return {
        ok: false,
        status: response.status,
        error: data?.description || `Telegram API returned HTTP ${response.status}`,
      };
    }
    return { ok: true, status: response.status };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Xác thực token bot qua Telegram getMe và trả về username cùng tên hiển thị của bot.
 */
export async function fetchTelegramBotInfo(
  botToken: string,
): Promise<{ ok: boolean; username?: string; firstName?: string; error?: string }> {
  const endpoint = `https://api.telegram.org/bot${botToken}/getMe`;
  try {
    const response = await fetch(endpoint, { method: 'GET' });
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
      result?: { username?: string; first_name?: string };
    } | null;
    if (!response.ok || !data?.ok || !data.result) {
      return {
        ok: false,
        error: data?.description || `Telegram API returned HTTP ${response.status}`,
      };
    }
    return {
      ok: true,
      username: data.result.username ?? '',
      firstName: data.result.first_name ?? '',
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Dò các cuộc trò chuyện gần nhất đã nhắn với bot thông qua Telegram getUpdates.
 */
export async function detectTelegramChats(
  botToken: string,
): Promise<{ ok: boolean; chats: DetectedTelegramChat[]; error?: string }> {
  const endpoint = `https://api.telegram.org/bot${botToken}/getUpdates?limit=20`;
  try {
    const response = await fetch(endpoint, { method: 'GET' });
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
      result?: Array<{
        message?: { chat?: { id?: number | string; type?: string; title?: string; username?: string; first_name?: string } };
        my_chat_member?: { chat?: { id?: number | string; type?: string; title?: string; username?: string; first_name?: string } };
        channel_post?: { chat?: { id?: number | string; type?: string; title?: string; username?: string; first_name?: string } };
      }>;
    } | null;
    if (!response.ok || !data?.ok || !Array.isArray(data.result)) {
      return {
        ok: false,
        chats: [],
        error: data?.description || `Telegram API returned HTTP ${response.status}`,
      };
    }

    const byId = new Map<string, DetectedTelegramChat>();
    for (const update of data.result) {
      const chat = update.message?.chat ?? update.my_chat_member?.chat ?? update.channel_post?.chat;
      if (!chat || chat.id === undefined || chat.id === null) continue;
      const id = String(chat.id);
      if (byId.has(id)) continue;
      const title =
        chat.title ||
        [chat.first_name, chat.username ? `(@${chat.username})` : ''].filter(Boolean).join(' ') ||
        id;
      byId.set(id, {
        id,
        type: chat.type ?? 'private',
        title,
      });
    }

    return { ok: true, chats: Array.from(byId.values()) };
  } catch (error) {
    return {
      ok: false,
      chats: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Gửi cảnh báo vận hành tới Telegram admin khi có sự cố thanh toán, NCC, hệ thống hoặc ticket mới.
 */
export async function sendAdminTelegramAlert(
  env: Env,
  message: string,
  context?: Record<string, unknown>,
): Promise<void> {
  if (customAlertTransport) {
    await customAlertTransport(message, context);
    return;
  }

  const config = await resolveTelegramAlertConfig(env);
  if (!config) {
    console.info('Telegram alert skipped (disabled or not configured)', { message, context });
    return;
  }

  const result = await sendTelegramMessage(config.botToken, config.chatId, message);
  if (!result.ok) {
    console.error('Telegram alert delivery failed', {
      status: result.status,
      error: result.error,
      message,
    });
  }
}
