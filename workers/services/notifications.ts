import type { Env } from '../types.ts';

export type AlertTransport = (message: string, context?: Record<string, unknown>) => Promise<void>;

let customAlertTransport: AlertTransport | null = null;

/**
 * Thay thế kênh gửi cảnh báo Telegram (chỉ dùng cho kiểm thử tự động).
 */
export function setAlertTransport(transport: AlertTransport | null): void {
  customAlertTransport = transport;
}

/**
 * Gửi cảnh báo vận hành tới Telegram admin khi có sự cố thanh toán, NCC hoặc ticket mới.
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

  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_ADMIN_CHAT_ID) {
    console.info('Telegram alert skipped (not configured)', { message, context });
    return;
  }

  const endpoint = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_ADMIN_CHAT_ID,
        text: message,
        disable_web_page_preview: true,
      }),
    });
    if (!response.ok) {
      console.error('Telegram alert API returned non-OK status', {
        status: response.status,
        message,
      });
    }
  } catch (error) {
    console.error('Telegram alert delivery failed', {
      error: error instanceof Error ? error.message : String(error),
      message,
    });
  }
}
