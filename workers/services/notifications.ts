import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../types.ts';
import { deleteSetting, getEncryptedSetting, getSetting, setSetting } from '../lib/settings.ts';

export type AlertTransport = (message: string, context?: Record<string, unknown>) => Promise<void>;

export const TELEGRAM_WEBHOOK_STATE_KEY = 'alerts.telegram_webhook_state';
export const TELEGRAM_WEBHOOK_VERSION = 2;
const TELEGRAM_CALLBACK_MAX_BYTES = 64;
const TELEGRAM_CALLBACK_TEXT_MAX_CHARS = 195;
const TELEGRAM_FOOTER_SEPARATOR = '\n\n━━━━━━━━━━━━━━';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const utf8Encoder = new TextEncoder();

export interface TelegramAlertConfig {
  botToken: string;
  chatId: string;
  source: 'db' | 'env';
}

export interface TelegramBotConfig {
  botToken: string;
  botUsername: string;
  adminChatId: string;
  alertsEnabled: boolean;
  shopEnabled: boolean;
  broadcastEnabled: boolean;
  broadcastChannelId: string;
  source: 'db' | 'env';
}

export interface DetectedTelegramChat {
  id: string;
  type: string;
  title: string;
}

export interface TelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

export interface SendTelegramOptions {
  parseMode?: 'HTML';
  replyMarkup?: TelegramInlineKeyboardMarkup;
}

export interface SendTelegramPhotoOptions {
  caption?: string;
  parseMode?: 'HTML';
  replyMarkup?: TelegramInlineKeyboardMarkup;
  fileName: string;
  contentType: string;
  fallbackToDocument?: boolean;
}

export interface TelegramAlertField {
  label: string;
  value: string;
  code?: boolean;
  rawHtml?: boolean;
  maxLength?: number;
  multiline?: boolean;
}

export interface TelegramAlertInput {
  icon: string;
  title: string;
  summary?: string;
  fields?: TelegramAlertField[];
  action?: string;
  actionLabel?: string;
  actionPath?: string;
  appOrigin?: string;
  buttons?: TelegramInlineButton[][];
}

interface TelegramApiResult {
  ok: boolean;
  error?: string;
  status?: number;
}

interface TelegramWebhookState {
  url: string;
  tokenHash: string;
  version?: number;
}

let customAlertTransport: AlertTransport | null = null;

/**
 * Thay thế kênh gửi cảnh báo Telegram (chỉ dùng cho kiểm thử tự động).
 */
export function setAlertTransport(transport: AlertTransport | null): void {
  customAlertTransport = transport;
}

/**
 * Escape các ký tự đặc biệt trước khi ghép dữ liệu động vào nội dung Telegram HTML.
 */
export function escapeTelegramHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTelegramHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

function truncateText(value: string, maxLen = 500): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(0, maxLen - 1))}…`;
}

/**
 * Ghép đường dẫn trang quản trị dạng HTTPS; trả về null nếu APP_ORIGIN không dùng HTTPS.
 */
export function buildHttpsAdminUrl(
  appOrigin: string | undefined,
  path: string | undefined,
): string | null {
  const origin = appOrigin?.trim() ?? '';
  const targetPath = path?.trim() ?? '';
  if (!origin.startsWith('https://') || !targetPath.startsWith('/')) {
    return null;
  }
  return `${origin.replace(/\/+$/, '')}${targetPath}`;
}

/**
 * Kiểm tra an toàn bàn phím inline (giới hạn 64 byte UTF-8 cho callback_data và URL HTTPS).
 */
export function sanitizeInlineKeyboard(
  rows: TelegramInlineButton[][] | undefined,
): TelegramInlineKeyboardMarkup | undefined {
  if (!rows || rows.length === 0) {
    return undefined;
  }
  const cleanRows: TelegramInlineButton[][] = [];
  for (const row of rows) {
    const cleanRow: TelegramInlineButton[] = [];
    for (const btn of row) {
      const text = btn.text.trim();
      if (!text) continue;
      if (btn.callback_data !== undefined) {
        const data = btn.callback_data.trim();
        if (data && utf8Encoder.encode(data).byteLength <= TELEGRAM_CALLBACK_MAX_BYTES) {
          cleanRow.push({ text, callback_data: data });
        }
        continue;
      }
      if (btn.url !== undefined) {
        const url = btn.url.trim();
        if (url.startsWith('https://')) {
          try {
            new URL(url);
            cleanRow.push({ text, url });
          } catch {
            // Bỏ qua URL không hợp lệ để tránh lỗi toàn bộ tin nhắn.
          }
        }
      }
    }
    if (cleanRow.length > 0) {
      cleanRows.push(cleanRow);
    }
  }
  return cleanRows.length > 0 ? { inline_keyboard: cleanRows } : undefined;
}

/**
 * Định dạng cảnh báo quản trị thành tin nhắn Telegram HTML rõ ràng, dễ đọc.
 */
export function formatTelegramAlert(input: TelegramAlertInput): string {
  const sections: string[] = [`${input.icon} <b>${escapeTelegramHtml(input.title)}</b>`];

  const summary = input.summary?.trim();
  if (summary) {
    sections.push(escapeTelegramHtml(truncateText(summary)));
  }

  const fieldLines: string[] = [];
  for (const field of input.fields ?? []) {
    const value = field.value.trim().replace(/\r\n/g, '\n');
    if (!value) continue;
    const label = escapeTelegramHtml(field.label.trim());
    if (field.rawHtml) {
      fieldLines.push(`• <b>${label}:</b> ${value}`);
    } else if (field.code) {
      const limited = truncateText(value, field.maxLength ?? 500);
      fieldLines.push(`• <b>${label}:</b> <code>${escapeTelegramHtml(limited)}</code>`);
    } else {
      const limited = truncateText(value, field.maxLength ?? 500);
      const escaped = escapeTelegramHtml(limited);
      if (field.multiline && limited.includes('\n')) {
        fieldLines.push(`• <b>${label}:</b>\n${escaped}`);
      } else {
        fieldLines.push(`• <b>${label}:</b> ${escaped}`);
      }
    }
  }
  if (fieldLines.length > 0) {
    sections.push(fieldLines.join('\n'));
  }

  const action = input.action?.trim();
  const actionLabel = input.actionLabel?.trim();
  const url = buildHttpsAdminUrl(input.appOrigin, input.actionPath);
  if (action || actionLabel) {
    if (url && action && actionLabel) {
      sections.push(
        `👉 ${escapeTelegramHtml(action)} tại <a href="${escapeTelegramHtml(url)}">${escapeTelegramHtml(actionLabel)}</a>`,
      );
    } else if (url && action) {
      sections.push(`👉 <a href="${escapeTelegramHtml(url)}">${escapeTelegramHtml(action)}</a>`);
    } else if (url && actionLabel) {
      sections.push(`👉 <a href="${escapeTelegramHtml(url)}">${escapeTelegramHtml(actionLabel)}</a>`);
    } else if (action && actionLabel) {
      sections.push(`👉 ${escapeTelegramHtml(action)} tại <b>${escapeTelegramHtml(actionLabel)}</b>`);
    } else {
      sections.push(`👉 ${escapeTelegramHtml(action || actionLabel || '')}`);
    }
  }

  return sections.join('\n\n');
}

/**
 * Ghép các nút thao tác trực tiếp cùng nút mở nhanh trang quản trị tương ứng (khi có HTTPS).
 */
export function buildTelegramAlertKeyboard(input: {
  buttons?: TelegramInlineButton[][];
  actionLabel?: string;
  actionPath?: string;
  appOrigin?: string;
}): TelegramInlineKeyboardMarkup | undefined {
  const rows: TelegramInlineButton[][] = (input.buttons ?? []).map((row) => [...row]);
  const url = buildHttpsAdminUrl(input.appOrigin, input.actionPath);
  if (url) {
    const alreadyHasUrl = rows.some((row) => row.some((btn) => btn.url === url));
    if (!alreadyHasUrl) {
      const shortLabel = (input.actionLabel ?? 'Quản trị')
        .replace(/^Quản trị\s*→\s*/i, '')
        .trim();
      rows.push([{ text: `🌐 Mở ${shortLabel || 'Quản trị'}`, url }]);
    }
  }
  return sanitizeInlineKeyboard(rows);
}

/**
 * Tạo nội dung và bàn phím inline cho tin nhắn kiểm tra kết nối bot Telegram.
 */
export function formatTelegramTestMessage(appOrigin?: string): {
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
} {
  const text = formatTelegramAlert({
    icon: '✅',
    title: 'KẾT NỐI BOT CẢNH BÁO THÀNH CÔNG',
    summary: 'Tiệm Digital đã kết nối bot Telegram quản trị.',
    fields: [
      {
        label: 'Nội dung nhận',
        value: 'Sự cố đơn hàng, tồn kho, biến động giá NCC, đối soát ví và ticket mới',
      },
      {
        label: 'Duyệt nhanh',
        value: 'Có thể duyệt giá, chuyển hết hàng, thử giao lại đơn và đối soát trực tiếp qua nút bấm',
      },
    ],
    action: 'Quản lý cấu hình',
    actionLabel: 'Quản trị → Cài đặt',
    actionPath: '/admin/settings',
    appOrigin,
  });

  const url = buildHttpsAdminUrl(appOrigin, '/admin/settings');
  const replyMarkup = sanitizeInlineKeyboard(
    url
      ? [
          [
            { text: '✅ Bấm thử duyệt ngay', callback_data: 'test:ok' },
            { text: '🌐 Mở Cài đặt', url },
          ],
        ]
      : [[{ text: '✅ Bấm thử duyệt ngay', callback_data: 'test:ok' }]],
  );

  return { text, replyMarkup };
}

/**
 * Định dạng thời gian ngắn theo múi giờ Việt Nam (UTC+7), ví dụ 20:15 31/12.
 */
export function formatVietnamTime(nowMs: number): string {
  const vn = new Date(nowMs + VN_OFFSET_MS);
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mm = String(vn.getUTCMinutes()).padStart(2, '0');
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mo = String(vn.getUTCMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} ${dd}/${mo}`;
}

/**
 * Gắn dòng kết quả xử lý vào cuối tin nhắn cảnh báo gốc và thay thế kết quả cũ nếu đã có.
 */
export function appendTelegramResultFooter(originalPlainText: string, footerHtml: string): string {
  const base = originalPlainText.includes(TELEGRAM_FOOTER_SEPARATOR)
    ? originalPlainText.slice(0, originalPlainText.indexOf(TELEGRAM_FOOTER_SEPARATOR))
    : originalPlainText;

  const lines = base.trimEnd().split('\n');
  const formattedLines = lines.map((line, idx) => {
    if (idx === 0) {
      const iconMatch = /^([^\p{L}\p{N}]+)\s+(.+)$/u.exec(line);
      if (iconMatch) {
        return `${escapeTelegramHtml(iconMatch[1])} <b>${escapeTelegramHtml(iconMatch[2])}</b>`;
      }
      return `<b>${escapeTelegramHtml(line)}</b>`;
    }
    const bulletMatch = /^(•\s+)([^:]+:)([\s\S]*)$/.exec(line);
    if (bulletMatch) {
      return `${escapeTelegramHtml(bulletMatch[1])}<b>${escapeTelegramHtml(bulletMatch[2])}</b>${escapeTelegramHtml(bulletMatch[3])}`;
    }
    return escapeTelegramHtml(line);
  });

  return `${formattedLines.join('\n')}${TELEGRAM_FOOTER_SEPARATOR}\n${footerHtml}`;
}

/**
 * Sinh hoặc lấy secret xác thực webhook Telegram (ưu tiên biến TELEGRAM_WEBHOOK_SECRET, mặc định suy dẫn HMAC từ DELIVERY_KEY).
 */
export function deriveTelegramWebhookSecret(env: Env, botToken: string): string {
  const explicit = env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (explicit) {
    return explicit;
  }
  return createHmac('sha256', env.DELIVERY_KEY)
    .update(`telegram-webhook:${botToken}`)
    .digest('base64url');
}

/**
 * So sánh secret webhook Telegram theo thời gian hằng để chống dò kênh bên.
 */
export function verifyTelegramWebhookSecret(expected: string, actual: string | null): boolean {
  if (!expected || !actual) {
    return false;
  }
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Lấy đầy đủ cấu hình bot Telegram dùng chung cho cả cảnh báo quản trị, bán hàng và thông báo khách.
 * Trả về null chỉ khi chưa cấu hình bot token.
 */
export async function resolveTelegramBotConfig(env: Env): Promise<TelegramBotConfig | null> {
  const [
    alertsEnabled,
    dbToken,
    dbChatId,
    botUsername,
    shopEnabled,
    broadcastEnabled,
    broadcastChannelId,
  ] = await Promise.all([
    getSetting<boolean>(env.DB, 'alerts.telegram_enabled', true),
    getEncryptedSetting(env.DB, 'alerts.telegram_bot_token', env.DELIVERY_KEY),
    getSetting<string>(env.DB, 'alerts.telegram_chat_id', ''),
    getSetting<string>(env.DB, 'alerts.telegram_bot_username', ''),
    getSetting<boolean>(env.DB, 'telegram.shop_enabled', true),
    getSetting<boolean>(env.DB, 'telegram.broadcast_enabled', true),
    getSetting<string>(env.DB, 'telegram.broadcast_channel_id', ''),
  ]);

  const botToken = (dbToken || env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!botToken) {
    return null;
  }

  return {
    botToken,
    botUsername: botUsername.trim(),
    adminChatId: (dbChatId || env.TELEGRAM_ADMIN_CHAT_ID || '').trim(),
    alertsEnabled: alertsEnabled !== false,
    shopEnabled: shopEnabled !== false,
    broadcastEnabled: broadcastEnabled !== false,
    broadcastChannelId: broadcastChannelId.trim(),
    source: dbToken ? 'db' : 'env',
  };
}

/**
 * Đọc username của bot từ DB hoặc gọi Telegram getMe một lần rồi lưu lại cache.
 */
export async function resolveTelegramBotUsername(env: Env, botToken: string): Promise<string> {
  const cached = (await getSetting<string>(env.DB, 'alerts.telegram_bot_username', '')).trim();
  if (cached) {
    return cached;
  }
  const info = await fetchTelegramBotInfo(botToken);
  const username = info.ok ? (info.username ?? '').trim() : '';
  if (username) {
    await setSetting(env.DB, 'alerts.telegram_bot_username', username, null, Date.now());
  }
  return username;
}

/**
 * Nhận diện lỗi khách hàng đã chặn bot hoặc xóa cuộc trò chuyện để ngừng gửi lặp.
 */
export function isTelegramBlockedError(result: {
  ok: boolean;
  status?: number;
  error?: string;
}): boolean {
  if (result.ok) {
    return false;
  }
  if (result.status === 403) {
    return true;
  }
  return /blocked|deactivated|chat not found|user is deactivated/i.test(result.error ?? '');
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

async function postTelegramJson(
  botToken: string,
  method: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; status?: number; description?: string }> {
  const endpoint = `https://api.telegram.org/bot${botToken}/${method}`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;
    if (!response.ok || data?.ok === false) {
      return {
        ok: false,
        status: response.status,
        description: data?.description || `Telegram API returned HTTP ${response.status}`,
      };
    }
    return { ok: true, status: response.status };
  } catch (error) {
    return {
      ok: false,
      description: error instanceof Error ? error.message : String(error),
    };
  }
}

async function postTelegramFormData(
  botToken: string,
  method: string,
  formData: FormData,
): Promise<{ ok: boolean; status?: number; description?: string }> {
  const endpoint = `https://api.telegram.org/bot${botToken}/${method}`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      body: formData,
    });
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;
    if (!response.ok || data?.ok === false) {
      return {
        ok: false,
        status: response.status,
        description: data?.description || `Telegram API returned HTTP ${response.status}`,
      };
    }
    return { ok: true, status: response.status };
  } catch (error) {
    return {
      ok: false,
      description: error instanceof Error ? error.message : String(error),
    };
  }
}

function buildTelegramMediaFormData(
  chatId: string,
  mediaField: 'photo' | 'document',
  bytes: ArrayBuffer,
  options: SendTelegramPhotoOptions,
  replyMarkup?: TelegramInlineKeyboardMarkup,
): FormData {
  const formData = new FormData();
  formData.append('chat_id', chatId);
  formData.append(mediaField, new Blob([bytes], { type: options.contentType }), options.fileName);
  if (options.caption) {
    if (options.parseMode) {
      formData.append('caption', options.caption);
      formData.append('parse_mode', options.parseMode);
    } else {
      formData.append('caption', truncateText(options.caption, 1024));
    }
  }
  if (replyMarkup) {
    formData.append('reply_markup', JSON.stringify(replyMarkup));
  }
  return formData;
}

/**
 * Đăng ký menu lệnh tiếng Việt hiển thị trong chat riêng với bot Telegram.
 */
export async function setTelegramBotCommands(botToken: string): Promise<TelegramApiResult> {
  const res = await postTelegramJson(botToken, 'setMyCommands', {
    scope: { type: 'all_private_chats' },
    commands: [
      { command: 'start', description: 'Mở menu cửa hàng Tiệm Digital' },
      { command: 'shop', description: 'Xem danh mục & sản phẩm' },
      { command: 'search', description: 'Tìm kiếm sản phẩm' },
      { command: 'orders', description: 'Đơn hàng của tôi (Web & Telegram)' },
      { command: 'wallet', description: 'Số dư ví & nạp tiền VietQR' },
      { command: 'account', description: 'Kết nối tài khoản Web ↔ Telegram' },
      { command: 'notify', description: 'Bật/tắt thông báo hàng mới & kho' },
      { command: 'help', description: 'Hướng dẫn & kênh hỗ trợ' },
    ],
  });
  return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: res.description };
}

/**
 * Đăng ký webhook nhận sự kiện tin nhắn và bấm nút inline từ Telegram.
 */
export async function setTelegramWebhook(
  botToken: string,
  webhookUrl: string,
  secretToken: string,
): Promise<TelegramApiResult> {
  const res = await postTelegramJson(botToken, 'setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message', 'callback_query'],
  });
  return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: res.description };
}

/**
 * Gỡ webhook Telegram hiện tại (giữ nguyên các bản cập nhật đang chờ).
 */
export async function deleteTelegramWebhook(botToken: string): Promise<TelegramApiResult> {
  const res = await postTelegramJson(botToken, 'deleteWebhook', {
    drop_pending_updates: false,
  });
  return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: res.description };
}

/**
 * Tự động đăng ký webhook Telegram (và menu lệnh) một lần cho mỗi cặp (APP_ORIGIN, bot token, version) khi chạy HTTPS.
 */
export async function ensureTelegramWebhook(
  env: Env,
  botToken: string,
  force = false,
): Promise<{ ok: boolean; url?: string; skipped?: boolean; error?: string }> {
  const webhookUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/api/telegram/webhook');
  if (!webhookUrl) {
    return { ok: true, skipped: true };
  }

  const tokenHash = createHash('sha256').update(botToken).digest('hex').slice(0, 16);
  if (!force) {
    const cached = await getSetting<TelegramWebhookState | null>(env.DB, TELEGRAM_WEBHOOK_STATE_KEY, null);
    if (
      cached &&
      cached.url === webhookUrl &&
      cached.tokenHash === tokenHash &&
      cached.version === TELEGRAM_WEBHOOK_VERSION
    ) {
      return { ok: true, url: webhookUrl, skipped: true };
    }
  }

  const secretToken = deriveTelegramWebhookSecret(env, botToken);
  const registered = await setTelegramWebhook(botToken, webhookUrl, secretToken);
  if (!registered.ok) {
    return { ok: false, url: webhookUrl, error: registered.error };
  }

  await setTelegramBotCommands(botToken).catch(() => undefined);

  await setSetting(
    env.DB,
    TELEGRAM_WEBHOOK_STATE_KEY,
    { url: webhookUrl, tokenHash, version: TELEGRAM_WEBHOOK_VERSION } satisfies TelegramWebhookState,
    null,
    Date.now(),
  );
  return { ok: true, url: webhookUrl };
}

/**
 * Gửi một tin nhắn qua Telegram Bot API, hỗ trợ HTML, nút bấm inline và tự fallback plain text nếu lỗi parse HTML.
 */
export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
  options?: SendTelegramOptions,
): Promise<TelegramApiResult> {
  const cleanMarkup = sanitizeInlineKeyboard(options?.replyMarkup?.inline_keyboard);
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    ...(options?.parseMode ? { parse_mode: options.parseMode } : {}),
    ...(cleanMarkup ? { reply_markup: cleanMarkup } : {}),
  };

  const firstAttempt = await postTelegramJson(botToken, 'sendMessage', payload);
  if (firstAttempt.ok) {
    return { ok: true, status: firstAttempt.status };
  }

  if (options?.parseMode && firstAttempt.status === 400 && /parse/i.test(firstAttempt.description ?? '')) {
    const fallbackPayload: Record<string, unknown> = {
      chat_id: chatId,
      text: stripTelegramHtml(text),
      disable_web_page_preview: true,
      ...(cleanMarkup ? { reply_markup: cleanMarkup } : {}),
    };
    const retry = await postTelegramJson(botToken, 'sendMessage', fallbackPayload);
    return retry.ok
      ? { ok: true, status: retry.status }
      : { ok: false, status: retry.status, error: retry.description };
  }

  return { ok: false, status: firstAttempt.status, error: firstAttempt.description };
}

/**
 * Gửi ảnh bằng chứng qua Telegram sendPhoto, tự fallback sang chú thích thuần nếu lỗi HTML
 * và sang sendDocument nếu Telegram từ chối định dạng hoặc kích thước ảnh.
 */
export async function sendTelegramPhoto(
  botToken: string,
  chatId: string,
  bytes: ArrayBuffer,
  options: SendTelegramPhotoOptions,
): Promise<TelegramApiResult> {
  const cleanMarkup = sanitizeInlineKeyboard(options.replyMarkup?.inline_keyboard);
  const firstAttempt = await postTelegramFormData(
    botToken,
    'sendPhoto',
    buildTelegramMediaFormData(chatId, 'photo', bytes, options, cleanMarkup),
  );
  if (firstAttempt.ok) {
    return { ok: true, status: firstAttempt.status };
  }

  const plainOptions: SendTelegramPhotoOptions = {
    ...options,
    parseMode: undefined,
    caption: options.caption ? truncateText(stripTelegramHtml(options.caption), 1024) : undefined,
  };

  if (options.parseMode && firstAttempt.status === 400 && /parse/i.test(firstAttempt.description ?? '')) {
    const retry = await postTelegramFormData(
      botToken,
      'sendPhoto',
      buildTelegramMediaFormData(chatId, 'photo', bytes, plainOptions, cleanMarkup),
    );
    return retry.ok
      ? { ok: true, status: retry.status }
      : { ok: false, status: retry.status, error: retry.description };
  }

  if (firstAttempt.status === 400 && options.fallbackToDocument !== false) {
    const docAttempt = await postTelegramFormData(
      botToken,
      'sendDocument',
      buildTelegramMediaFormData(chatId, 'document', bytes, options, cleanMarkup),
    );
    if (docAttempt.ok) {
      return { ok: true, status: docAttempt.status };
    }
    if (options.parseMode && docAttempt.status === 400 && /parse/i.test(docAttempt.description ?? '')) {
      const docRetry = await postTelegramFormData(
        botToken,
        'sendDocument',
        buildTelegramMediaFormData(chatId, 'document', bytes, plainOptions, cleanMarkup),
      );
      return docRetry.ok
        ? { ok: true, status: docRetry.status }
        : { ok: false, status: docRetry.status, error: docRetry.description };
    }
    return { ok: false, status: docAttempt.status, error: docAttempt.description };
  }

  return { ok: false, status: firstAttempt.status, error: firstAttempt.description };
}

/**
 * Phản hồi nhanh cho thao tác bấm nút inline (tắt vòng xoay loading trên ứng dụng Telegram).
 */
export async function answerCallbackQuery(
  botToken: string,
  callbackQueryId: string,
  options?: { text?: string; showAlert?: boolean },
): Promise<TelegramApiResult> {
  const res = await postTelegramJson(botToken, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...(options?.text ? { text: truncateText(options.text, TELEGRAM_CALLBACK_TEXT_MAX_CHARS) } : {}),
    ...(options?.showAlert ? { show_alert: true } : {}),
  });
  return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: res.description };
}

/**
 * Cập nhật nội dung và bàn phím inline của tin nhắn cảnh báo sau khi admin thao tác trên Telegram.
 */
export async function editMessageText(
  botToken: string,
  chatId: string | number,
  messageId: number,
  text: string,
  options?: SendTelegramOptions,
): Promise<TelegramApiResult> {
  const replyMarkup = options?.replyMarkup
    ? sanitizeInlineKeyboard(options.replyMarkup.inline_keyboard) ?? { inline_keyboard: [] }
    : undefined;
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    disable_web_page_preview: true,
    ...(options?.parseMode ? { parse_mode: options.parseMode } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };

  const firstAttempt = await postTelegramJson(botToken, 'editMessageText', payload);
  if (firstAttempt.ok || /message is not modified/i.test(firstAttempt.description ?? '')) {
    return { ok: true, status: firstAttempt.status };
  }

  if (options?.parseMode && firstAttempt.status === 400 && /parse/i.test(firstAttempt.description ?? '')) {
    const fallbackPayload: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      text: stripTelegramHtml(text),
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    const retry = await postTelegramJson(botToken, 'editMessageText', fallbackPayload);
    if (retry.ok || /message is not modified/i.test(retry.description ?? '')) {
      return { ok: true, status: retry.status };
    }
    return { ok: false, status: retry.status, error: retry.description };
  }

  return { ok: false, status: firstAttempt.status, error: firstAttempt.description };
}

/**
 * Cập nhật chú thích (caption) và bàn phím inline của tin nhắn ảnh trên Telegram.
 */
export async function editMessageCaption(
  botToken: string,
  chatId: string | number,
  messageId: number,
  caption: string,
  options?: SendTelegramOptions,
): Promise<TelegramApiResult> {
  const replyMarkup = options?.replyMarkup
    ? sanitizeInlineKeyboard(options.replyMarkup.inline_keyboard) ?? { inline_keyboard: [] }
    : undefined;
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    caption,
    ...(options?.parseMode ? { parse_mode: options.parseMode } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };

  const firstAttempt = await postTelegramJson(botToken, 'editMessageCaption', payload);
  if (firstAttempt.ok || /message is not modified/i.test(firstAttempt.description ?? '')) {
    return { ok: true, status: firstAttempt.status };
  }

  if (options?.parseMode && firstAttempt.status === 400 && /parse/i.test(firstAttempt.description ?? '')) {
    const fallbackPayload: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      caption: truncateText(stripTelegramHtml(caption), 1024),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    const retry = await postTelegramJson(botToken, 'editMessageCaption', fallbackPayload);
    if (retry.ok || /message is not modified/i.test(retry.description ?? '')) {
      return { ok: true, status: retry.status };
    }
    return { ok: false, status: retry.status, error: retry.description };
  }

  return { ok: false, status: firstAttempt.status, error: firstAttempt.description };
}

/**
 * Chỉ cập nhật bàn phím inline của tin nhắn (ví dụ đổi sang bước xác nhận 2 lớp hoặc xóa nút).
 */
export async function editMessageReplyMarkup(
  botToken: string,
  chatId: string | number,
  messageId: number,
  replyMarkup?: TelegramInlineKeyboardMarkup,
): Promise<TelegramApiResult> {
  const cleanMarkup = sanitizeInlineKeyboard(replyMarkup?.inline_keyboard) ?? { inline_keyboard: [] };
  const res = await postTelegramJson(botToken, 'editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: cleanMarkup,
  });
  if (res.ok || /message is not modified/i.test(res.description ?? '')) {
    return { ok: true, status: res.status };
  }
  return { ok: false, status: res.status, error: res.description };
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

async function fetchTelegramUpdatesOnce(botToken: string): Promise<{
  ok: boolean;
  status?: number;
  chats: DetectedTelegramChat[];
  error?: string;
}> {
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
        status: response.status,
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

    return { ok: true, status: response.status, chats: Array.from(byId.values()) };
  } catch (error) {
    return {
      ok: false,
      chats: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Dò các cuộc trò chuyện gần nhất đã nhắn với bot; tự gỡ webhook tạm khi gặp HTTP 409 rồi thử lại một lần.
 */
export async function detectTelegramChats(
  botToken: string,
  env?: Env,
): Promise<{ ok: boolean; chats: DetectedTelegramChat[]; error?: string }> {
  const first = await fetchTelegramUpdatesOnce(botToken);
  if (first.ok || first.status !== 409) {
    return { ok: first.ok, chats: first.chats, error: first.error };
  }

  await deleteTelegramWebhook(botToken);
  if (env) {
    await deleteSetting(env.DB, TELEGRAM_WEBHOOK_STATE_KEY);
  }
  const retry = await fetchTelegramUpdatesOnce(botToken);
  return { ok: retry.ok, chats: retry.chats, error: retry.error };
}

/**
 * Gửi cảnh báo vận hành tới Telegram admin khi có sự cố thanh toán, NCC, hệ thống hoặc ticket mới.
 */
export async function sendAdminTelegramAlert(
  env: Env,
  message: string,
  context?: Record<string, unknown>,
  options?: SendTelegramOptions,
): Promise<void> {
  if (customAlertTransport) {
    const mergedContext = options?.replyMarkup
      ? { ...context, replyMarkup: options.replyMarkup }
      : context;
    await customAlertTransport(message, mergedContext);
    return;
  }

  const config = await resolveTelegramAlertConfig(env);
  if (!config) {
    console.info('Telegram alert skipped (disabled or not configured)', { message, context });
    return;
  }

  const hasCallbackButtons = Boolean(
    options?.replyMarkup?.inline_keyboard.some((row) => row.some((btn) => Boolean(btn.callback_data))),
  );
  if (hasCallbackButtons && env.APP_ORIGIN?.trim().startsWith('https://')) {
    try {
      const hookResult = await ensureTelegramWebhook(env, config.botToken);
      if (!hookResult.ok) {
        console.warn('Telegram webhook auto-registration failed', { error: hookResult.error });
      }
    } catch (error) {
      console.warn('Telegram webhook auto-registration threw', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const result = await sendTelegramMessage(config.botToken, config.chatId, message, options);
  if (!result.ok) {
    console.error('Telegram alert delivery failed', {
      status: result.status,
      error: result.error,
      message,
    });
  }
}

/**
 * Gửi cảnh báo quản trị có cấu trúc tiếng Việt (HTML) kèm nút duyệt/thao tác nhanh trên Telegram.
 */
export async function sendStructuredAdminAlert(
  env: Env,
  input: Omit<TelegramAlertInput, 'appOrigin'> & { context?: Record<string, unknown> },
): Promise<void> {
  const text = formatTelegramAlert({ ...input, appOrigin: env.APP_ORIGIN });
  const replyMarkup = buildTelegramAlertKeyboard({
    buttons: input.buttons,
    actionLabel: input.actionLabel,
    actionPath: input.actionPath,
    appOrigin: env.APP_ORIGIN,
  });
  await sendAdminTelegramAlert(env, text, input.context, {
    parseMode: 'HTML',
    replyMarkup,
  });
}

/**
 * Gửi cảnh báo quản trị kèm tệp ảnh bằng chứng tới Telegram mà không làm gián đoạn luồng tải ảnh.
 */
export async function sendStructuredAdminPhotoAlert(
  env: Env,
  input: Omit<TelegramAlertInput, 'appOrigin'> & {
    bytes: ArrayBuffer;
    fileName: string;
    contentType: string;
    context?: Record<string, unknown>;
  },
): Promise<void> {
  const caption = formatTelegramAlert({ ...input, appOrigin: env.APP_ORIGIN });
  const replyMarkup = buildTelegramAlertKeyboard({
    buttons: input.buttons,
    actionLabel: input.actionLabel,
    actionPath: input.actionPath,
    appOrigin: env.APP_ORIGIN,
  });

  if (customAlertTransport) {
    await customAlertTransport(caption, {
      ...input.context,
      ...(replyMarkup ? { replyMarkup } : {}),
      attachment: {
        fileName: input.fileName,
        contentType: input.contentType,
        sizeBytes: input.bytes.byteLength,
      },
    });
    return;
  }

  const config = await resolveTelegramAlertConfig(env);
  if (!config) {
    console.info('Telegram photo alert skipped (disabled or not configured)', {
      fileName: input.fileName,
      context: input.context,
    });
    return;
  }

  const result = await sendTelegramPhoto(config.botToken, config.chatId, input.bytes, {
    caption,
    parseMode: 'HTML',
    replyMarkup,
    fileName: input.fileName,
    contentType: input.contentType,
  });
  if (!result.ok) {
    console.error('Telegram photo alert delivery failed', {
      status: result.status,
      error: result.error,
      fileName: input.fileName,
    });
  }
}
