import { createHash, randomBytes } from 'node:crypto';
import type { Env, SessionUser } from '../types.ts';
import { fetchHubProfile, isHubReady } from '../lib/hub.ts';
import { createId } from '../lib/ids.ts';
import { recordAuditLog } from './audit.ts';
import {
  buildHttpsAdminUrl,
  escapeTelegramHtml,
  isTelegramBlockedError,
  resolveTelegramBotConfig,
  resolveTelegramBotUsername,
  sendTelegramMessage,
} from './notifications.ts';
import { saveHubProfile } from './users.ts';

const LINK_TOKEN_TTL_MS = 15 * 60 * 1000;
const HUB_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface TelegramChatUser {
  chatId: string;
  username?: string;
  firstName?: string;
  lastName?: string;
}

export interface TelegramSubscriberRow {
  chat_id: string;
  user_id: string | null;
  telegram_username: string;
  first_name: string;
  last_name: string;
  notify_products: number;
  is_blocked: number;
  state_kind: string | null;
  state_json: string | null;
  state_expires_at: number | null;
  linked_at: number | null;
  last_seen_at: number;
  created_at: number;
  updated_at: number;
}

export interface TelegramLinkPreview {
  chatId: string;
  telegramUsername: string;
  telegramName: string;
  expiresAt: number;
}

export type ActiveLinkedUserResult =
  | { status: 'unlinked'; subscriber: TelegramSubscriberRow | null }
  | { status: 'banned'; subscriber: TelegramSubscriberRow }
  | { status: 'active'; user: SessionUser; subscriber: TelegramSubscriberRow };

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function generateRawToken(): string {
  return randomBytes(16).toString('base64url');
}

function generateShortCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let code = '';
  for (const byte of bytes) {
    code += SHORT_CODE_ALPHABET[byte % SHORT_CODE_ALPHABET.length];
  }
  return code;
}

/**
 * Tạo nhãn hiển thị ngắn gọn cho người dùng Telegram.
 */
export function formatTelegramDisplayName(info: {
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}): string {
  const fullName = [info.firstName, info.lastName].filter(Boolean).join(' ').trim();
  if (fullName) {
    return fullName;
  }
  const cleanUsername = (info.username ?? '').trim().replace(/^@+/, '');
  return cleanUsername ? `@${cleanUsername}` : 'Khách Telegram';
}

/**
 * Lưu hoặc cập nhật hồ sơ người dùng Telegram vừa tương tác với bot và mở lại cờ is_blocked.
 */
export async function upsertTelegramSubscriber(
  db: D1Database,
  chat: TelegramChatUser,
  nowMs: number = Date.now(),
): Promise<TelegramSubscriberRow> {
  const username = (chat.username ?? '').trim().replace(/^@+/, '');
  const firstName = (chat.firstName ?? '').trim().slice(0, 120);
  const lastName = (chat.lastName ?? '').trim().slice(0, 120);
  await db
    .prepare(
      `INSERT INTO telegram_subscribers (
        chat_id, telegram_username, first_name, last_name,
        notify_products, is_blocked, last_seen_at, created_at, updated_at
      ) VALUES (?1, ?2, ?3, ?4, 1, 0, ?5, ?5, ?5)
      ON CONFLICT(chat_id) DO UPDATE SET
        telegram_username = excluded.telegram_username,
        first_name = excluded.first_name,
        last_name = excluded.last_name,
        is_blocked = 0,
        last_seen_at = excluded.last_seen_at,
        updated_at = excluded.updated_at`,
    )
    .bind(chat.chatId, username, firstName, lastName, nowMs)
    .run();

  const row = await db
    .prepare('SELECT * FROM telegram_subscribers WHERE chat_id = ?1')
    .bind(chat.chatId)
    .first<TelegramSubscriberRow>();
  return row!;
}

/**
 * Đọc bản ghi người theo dõi Telegram theo Chat ID.
 */
export function getSubscriberByChatId(
  db: D1Database,
  chatId: string,
): Promise<TelegramSubscriberRow | null> {
  return db
    .prepare('SELECT * FROM telegram_subscribers WHERE chat_id = ?1')
    .bind(chatId)
    .first<TelegramSubscriberRow>();
}

/**
 * Đọc bản ghi người theo dõi Telegram đang liên kết với tài khoản Web.
 */
export function getSubscriberByUserId(
  db: D1Database,
  userId: string,
): Promise<TelegramSubscriberRow | null> {
  return db
    .prepare('SELECT * FROM telegram_subscribers WHERE user_id = ?1')
    .bind(userId)
    .first<TelegramSubscriberRow>();
}

/**
 * Lưu hoặc xóa trạng thái hội thoại tạm thời (tìm kiếm, nhập thông tin đơn, xác nhận đặt hàng, nhập tiền nạp ví).
 */
export async function setSubscriberState(
  db: D1Database,
  chatId: string,
  state: { kind: string; data: Record<string, unknown>; expiresAt: number } | null,
  nowMs: number = Date.now(),
): Promise<void> {
  if (!state) {
    await db
      .prepare(
        `UPDATE telegram_subscribers
         SET state_kind = NULL, state_json = NULL, state_expires_at = NULL, updated_at = ?1
         WHERE chat_id = ?2`,
      )
      .bind(nowMs, chatId)
      .run();
    return;
  }
  await db
    .prepare(
      `UPDATE telegram_subscribers
       SET state_kind = ?1, state_json = ?2, state_expires_at = ?3, updated_at = ?4
       WHERE chat_id = ?5`,
    )
    .bind(state.kind, JSON.stringify(state.data), state.expiresAt, nowMs, chatId)
    .run();
}

/**
 * Cập nhật tùy chọn nhận thông báo sản phẩm mới và bổ sung tồn kho theo Chat ID.
 */
export async function toggleSubscriberNotifications(
  db: D1Database,
  chatId: string,
  notifyProducts: boolean,
  nowMs: number = Date.now(),
): Promise<void> {
  await db
    .prepare(
      'UPDATE telegram_subscribers SET notify_products = ?1, updated_at = ?2 WHERE chat_id = ?3',
    )
    .bind(notifyProducts ? 1 : 0, nowMs, chatId)
    .run();
}

/**
 * Cập nhật tùy chọn nhận thông báo Telegram cho tài khoản Web đã liên kết.
 */
export async function updateUserTelegramNotifications(
  db: D1Database,
  userId: string,
  notifyProducts: boolean,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const result = await db
    .prepare(
      'UPDATE telegram_subscribers SET notify_products = ?1, updated_at = ?2 WHERE user_id = ?3',
    )
    .bind(notifyProducts ? 1 : 0, nowMs, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Đánh dấu người dùng đã chặn bot Telegram để hệ thống không gửi lặp.
 */
export async function markSubscriberBlocked(
  db: D1Database,
  chatId: string,
  nowMs: number = Date.now(),
): Promise<void> {
  await db
    .prepare(
      'UPDATE telegram_subscribers SET is_blocked = 1, updated_at = ?1 WHERE chat_id = ?2',
    )
    .bind(nowMs, chatId)
    .run();
}

/**
 * Tạo liên kết một lần từ Web sang Telegram (deep-link và mã rút gọn dự phòng).
 */
export async function createWebToTelegramLinkToken(
  env: Env,
  userId: string,
  nowMs: number = Date.now(),
): Promise<
  | {
      ok: true;
      rawToken: string;
      shortCode: string;
      botUsername: string;
      deepLinkUrl: string | null;
      expiresAt: number;
    }
  | { ok: false; error: string }
> {
  const config = await resolveTelegramBotConfig(env);
  if (!config) {
    return { ok: false, error: 'Telegram bot is not configured' };
  }

  const botUsername =
    config.botUsername || (await resolveTelegramBotUsername(env, config.botToken));
  const rawToken = generateRawToken();
  const shortCode = generateShortCode();
  const expiresAt = nowMs + LINK_TOKEN_TTL_MS;

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE telegram_link_tokens
       SET consumed_at = ?1
       WHERE direction = 'web_to_tg' AND user_id = ?2 AND consumed_at IS NULL`,
    ).bind(nowMs, userId),
    env.DB.prepare(
      `INSERT INTO telegram_link_tokens (
        id, token_hash, short_code, direction, user_id, expires_at, created_at
      ) VALUES (?1, ?2, ?3, 'web_to_tg', ?4, ?5, ?6)`,
    ).bind(createId('tlt'), hashToken(rawToken), shortCode, userId, expiresAt, nowMs),
  ]);

  const deepLinkUrl = botUsername
    ? `https://t.me/${botUsername}?start=link_${rawToken}`
    : null;

  return { ok: true, rawToken, shortCode, botUsername, deepLinkUrl, expiresAt };
}

/**
 * Tạo liên kết một lần từ Telegram sang trang Tài khoản trên Web để khách đăng nhập và xác nhận 1 chạm.
 */
export async function createTelegramToWebLinkToken(
  env: Env,
  chat: TelegramChatUser,
  nowMs: number = Date.now(),
): Promise<{ rawToken: string; webLinkUrl: string | null; expiresAt: number }> {
  const rawToken = generateRawToken();
  const expiresAt = nowMs + LINK_TOKEN_TTL_MS;
  const username = (chat.username ?? '').trim().replace(/^@+/, '');
  const displayName = formatTelegramDisplayName(chat);

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE telegram_link_tokens
       SET consumed_at = ?1
       WHERE direction = 'tg_to_web' AND chat_id = ?2 AND consumed_at IS NULL`,
    ).bind(nowMs, chat.chatId),
    env.DB.prepare(
      `INSERT INTO telegram_link_tokens (
        id, token_hash, direction, chat_id, telegram_username, telegram_name, expires_at, created_at
      ) VALUES (?1, ?2, 'tg_to_web', ?3, ?4, ?5, ?6, ?7)`,
    ).bind(
      createId('tlt'),
      hashToken(rawToken),
      chat.chatId,
      username,
      displayName,
      expiresAt,
      nowMs,
    ),
  ]);

  const origin = env.APP_ORIGIN?.trim().replace(/\/+$/, '') ?? '';
  const webLinkUrl = origin ? `${origin}/account?tg_link=${encodeURIComponent(rawToken)}` : null;

  return { rawToken, webLinkUrl, expiresAt };
}

async function applyAccountLink(
  db: D1Database,
  params: {
    userId: string;
    chatId: string;
    telegramUsername?: string;
    firstName?: string;
    lastName?: string;
    direction: 'web_to_tg' | 'tg_to_web';
    nowMs: number;
  },
): Promise<void> {
  const { userId, chatId, nowMs } = params;
  const username = (params.telegramUsername ?? '').trim().replace(/^@+/, '');
  const firstName = (params.firstName ?? '').trim().slice(0, 120);
  const lastName = (params.lastName ?? '').trim().slice(0, 120);

  await db.batch([
    db
      .prepare(
        `UPDATE telegram_subscribers
         SET user_id = NULL, linked_at = NULL, state_kind = NULL, state_json = NULL, state_expires_at = NULL, updated_at = ?1
         WHERE user_id = ?2 AND chat_id != ?3`,
      )
      .bind(nowMs, userId, chatId),
    db
      .prepare(
        `UPDATE user
         SET telegramChatId = NULL, updatedAt = ?1
         WHERE telegramChatId = ?2 AND id != ?3`,
      )
      .bind(nowMs, chatId, userId),
    db
      .prepare(
        `INSERT INTO telegram_subscribers (
          chat_id, user_id, telegram_username, first_name, last_name,
          notify_products, is_blocked, linked_at, last_seen_at, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, ?6, ?6, ?6, ?6)
        ON CONFLICT(chat_id) DO UPDATE SET
          user_id = excluded.user_id,
          telegram_username = CASE WHEN excluded.telegram_username != '' THEN excluded.telegram_username ELSE telegram_subscribers.telegram_username END,
          first_name = CASE WHEN excluded.first_name != '' THEN excluded.first_name ELSE telegram_subscribers.first_name END,
          last_name = CASE WHEN excluded.last_name != '' THEN excluded.last_name ELSE telegram_subscribers.last_name END,
          is_blocked = 0,
          linked_at = excluded.linked_at,
          last_seen_at = excluded.last_seen_at,
          updated_at = excluded.updated_at`,
      )
      .bind(chatId, userId, username, firstName, lastName, nowMs),
    db
      .prepare('UPDATE user SET telegramChatId = ?1, updatedAt = ?2 WHERE id = ?3')
      .bind(chatId, nowMs, userId),
  ]);

  await recordAuditLog(db, {
    actorId: userId,
    actorRole: 'customer',
    action: 'telegram_account_linked',
    entityType: 'user',
    entityId: userId,
    metadata: { chatId, direction: params.direction },
    nowMs,
  });
}

/**
 * Tiêu thụ token hoặc mã rút gọn từ Web để gắn tài khoản Web với chat Telegram hiện tại (1-1, dùng một lần).
 */
export async function consumeWebToTelegramToken(
  env: Env,
  params: { tokenOrCode: string; chat: TelegramChatUser; nowMs?: number },
): Promise<
  | { ok: true; user: { id: string; name: string; username: string | null } }
  | { ok: false; error: string }
> {
  const nowMs = params.nowMs ?? Date.now();
  const raw = params.tokenOrCode.trim();
  if (!raw) {
    return { ok: false, error: 'Mã liên kết không hợp lệ.' };
  }

  const tokenHash = hashToken(raw);
  const upperCode = raw.toUpperCase();
  const consumed = await env.DB.prepare(
    `UPDATE telegram_link_tokens
     SET consumed_at = ?1
     WHERE direction = 'web_to_tg'
       AND (token_hash = ?2 OR short_code = ?3)
       AND consumed_at IS NULL
       AND expires_at > ?1
       AND user_id IS NOT NULL
     RETURNING user_id`,
  )
    .bind(nowMs, tokenHash, upperCode)
    .first<{ user_id: string }>();

  if (!consumed?.user_id) {
    return { ok: false, error: 'Mã liên kết không tồn tại, đã được sử dụng hoặc đã hết hạn.' };
  }

  const user = await env.DB.prepare(
    `SELECT id, name, username, status FROM user WHERE id = ?1`,
  )
    .bind(consumed.user_id)
    .first<{ id: string; name: string; username: string | null; status: string }>();

  if (!user || user.status === 'banned') {
    return { ok: false, error: 'Tài khoản Web không tồn tại hoặc đang bị khóa.' };
  }

  await applyAccountLink(env.DB, {
    userId: user.id,
    chatId: params.chat.chatId,
    telegramUsername: params.chat.username,
    firstName: params.chat.firstName,
    lastName: params.chat.lastName,
    direction: 'web_to_tg',
    nowMs,
  });

  return { ok: true, user: { id: user.id, name: user.name, username: user.username } };
}

/**
 * Xem trước thông tin Telegram đang chờ xác nhận liên kết trên Web (chống liên kết nhầm/CSRF).
 */
export async function previewTelegramToWebToken(
  db: D1Database,
  rawToken: string,
  nowMs: number = Date.now(),
): Promise<
  | { ok: true; preview: TelegramLinkPreview }
  | { ok: false; statusCode: 404 | 410; error: string }
> {
  const token = rawToken.trim();
  if (!token) {
    return { ok: false, statusCode: 404, error: 'Link token not found' };
  }

  const row = await db
    .prepare(
      `SELECT chat_id, telegram_username, telegram_name, expires_at, consumed_at
       FROM telegram_link_tokens
       WHERE direction = 'tg_to_web' AND token_hash = ?1`,
    )
    .bind(hashToken(token))
    .first<{
      chat_id: string | null;
      telegram_username: string;
      telegram_name: string;
      expires_at: number;
      consumed_at: number | null;
    }>();

  if (!row || !row.chat_id) {
    return { ok: false, statusCode: 404, error: 'Link token not found' };
  }
  if (row.consumed_at !== null || row.expires_at <= nowMs) {
    return { ok: false, statusCode: 410, error: 'Link token has expired or already been used' };
  }

  return {
    ok: true,
    preview: {
      chatId: row.chat_id,
      telegramUsername: row.telegram_username,
      telegramName: row.telegram_name || row.chat_id,
      expiresAt: row.expires_at,
    },
  };
}

/**
 * Xác nhận liên kết từ trang Tài khoản Web về cuộc trò chuyện Telegram đang chờ và gửi thông báo chào mừng.
 */
export async function consumeTelegramToWebToken(
  env: Env,
  params: { rawToken: string; userId: string; nowMs?: number },
): Promise<
  | {
      ok: true;
      chatId: string;
      telegramUsername: string;
      telegramName: string;
    }
  | { ok: false; statusCode: 404 | 410; error: string }
> {
  const nowMs = params.nowMs ?? Date.now();
  const token = params.rawToken.trim();
  if (!token) {
    return { ok: false, statusCode: 404, error: 'Link token not found' };
  }

  const consumed = await env.DB.prepare(
    `UPDATE telegram_link_tokens
     SET consumed_at = ?1
     WHERE direction = 'tg_to_web'
       AND token_hash = ?2
       AND consumed_at IS NULL
       AND expires_at > ?1
       AND chat_id IS NOT NULL
     RETURNING chat_id, telegram_username, telegram_name`,
  )
    .bind(nowMs, hashToken(token))
    .first<{
      chat_id: string;
      telegram_username: string;
      telegram_name: string;
    }>();

  if (!consumed) {
    const exists = await env.DB.prepare(
      `SELECT 1 FROM telegram_link_tokens WHERE direction = 'tg_to_web' AND token_hash = ?1`,
    )
      .bind(hashToken(token))
      .first();
    return exists
      ? { ok: false, statusCode: 410, error: 'Link token has expired or already been used' }
      : { ok: false, statusCode: 404, error: 'Link token not found' };
  }

  await applyAccountLink(env.DB, {
    userId: params.userId,
    chatId: consumed.chat_id,
    telegramUsername: consumed.telegram_username,
    firstName: consumed.telegram_name,
    direction: 'tg_to_web',
    nowMs,
  });

  const config = await resolveTelegramBotConfig(env);
  if (config) {
    const webUser = await env.DB.prepare('SELECT name, username FROM user WHERE id = ?1')
      .bind(params.userId)
      .first<{ name: string; username: string | null }>();
    const label = webUser?.username ? `@${webUser.username}` : (webUser?.name ?? 'Tiệm Digital');
    const shopUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/account');
    const text = [
      '✅ <b>LIÊN KẾT TÀI KHOẢN THÀNH CÔNG</b>',
      `Tài khoản Telegram này đã kết nối với tài khoản Web <b>${escapeTelegramHtml(label)}</b>.`,
      'Từ giờ bạn có thể xem ví, mua hàng, thanh toán VietQR và nhận mã hàng trực tiếp tại đây.',
    ].join('\n\n');
    const sent = await sendTelegramMessage(config.botToken, consumed.chat_id, text, {
      parseMode: 'HTML',
      replyMarkup: {
        inline_keyboard: [
          [{ text: '🛍️ Mở cửa hàng', callback_data: 'tg:cats:0' }],
          [
            { text: '💳 Ví của tôi', callback_data: 'tg:wal' },
            ...(shopUrl ? [{ text: '🌐 Tài khoản Web', url: shopUrl }] : []),
          ],
        ],
      },
    });
    if (isTelegramBlockedError(sent)) {
      await markSubscriberBlocked(env.DB, consumed.chat_id, nowMs);
    }
  }

  return {
    ok: true,
    chatId: consumed.chat_id,
    telegramUsername: consumed.telegram_username,
    telegramName: consumed.telegram_name,
  };
}

/**
 * Ngắt liên kết Telegram theo tài khoản Web.
 */
export async function unlinkTelegramByUserId(
  env: Env,
  userId: string,
  actorRole: 'customer' | 'admin' = 'customer',
  nowMs: number = Date.now(),
): Promise<boolean> {
  const existingSub = await getSubscriberByUserId(env.DB, userId);
  const existingUser = await env.DB.prepare('SELECT telegramChatId FROM user WHERE id = ?1')
    .bind(userId)
    .first<{ telegramChatId: string | null }>();
  const hadLink = Boolean(existingSub || existingUser?.telegramChatId);

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE telegram_subscribers
       SET user_id = NULL, linked_at = NULL, state_kind = NULL, state_json = NULL, state_expires_at = NULL, updated_at = ?1
       WHERE user_id = ?2`,
    ).bind(nowMs, userId),
    env.DB.prepare('UPDATE user SET telegramChatId = NULL, updatedAt = ?1 WHERE id = ?2').bind(
      nowMs,
      userId,
    ),
  ]);

  if (hadLink) {
    await recordAuditLog(env.DB, {
      actorId: userId,
      actorRole,
      action: 'telegram_account_unlinked',
      entityType: 'user',
      entityId: userId,
      metadata: { chatId: existingSub?.chat_id ?? existingUser?.telegramChatId ?? null },
      nowMs,
    });
  }

  return hadLink;
}

/**
 * Ngắt liên kết tài khoản Web theo Chat ID Telegram.
 */
export async function unlinkTelegramByChatId(
  env: Env,
  chatId: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const subscriber = await getSubscriberByChatId(env.DB, chatId);
  const userId = subscriber?.user_id ?? null;

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE telegram_subscribers
       SET user_id = NULL, linked_at = NULL, state_kind = NULL, state_json = NULL, state_expires_at = NULL, updated_at = ?1
       WHERE chat_id = ?2`,
    ).bind(nowMs, chatId),
    ...(userId
      ? [
          env.DB.prepare(
            'UPDATE user SET telegramChatId = NULL, updatedAt = ?1 WHERE id = ?2 AND telegramChatId = ?3',
          ).bind(nowMs, userId, chatId),
        ]
      : []),
  ]);

  if (userId) {
    await recordAuditLog(env.DB, {
      actorId: userId,
      actorRole: 'customer',
      action: 'telegram_account_unlinked',
      entityType: 'user',
      entityId: userId,
      metadata: { chatId, source: 'telegram' },
      nowMs,
    });
    return true;
  }
  return false;
}

/**
 * Phân giải tài khoản Web đang liên kết với chat Telegram và định kỳ đồng bộ trạng thái khóa từ Hub.
 */
export async function resolveActiveLinkedUser(
  env: Env,
  chatId: string,
  nowMs: number = Date.now(),
): Promise<ActiveLinkedUserResult> {
  const subscriber = await getSubscriberByChatId(env.DB, chatId);
  if (!subscriber || !subscriber.user_id) {
    return { status: 'unlinked', subscriber };
  }

  let row = await env.DB.prepare(
    `SELECT id, name, username, role, status, telegramChatId, hubCheckedAt
     FROM user
     WHERE id = ?1`,
  )
    .bind(subscriber.user_id)
    .first<{
      id: string;
      name: string;
      username: string | null;
      role: 'customer' | 'admin';
      status: 'active' | 'banned';
      telegramChatId: string | null;
      hubCheckedAt: number;
    }>();

  if (!row) {
    return { status: 'unlinked', subscriber };
  }

  if (isHubReady(env) && nowMs - Number(row.hubCheckedAt ?? 0) >= HUB_CHECK_INTERVAL_MS) {
    const userId = row.id;
    try {
      const profile = await fetchHubProfile(env, userId);
      await saveHubProfile(env.DB, profile, nowMs);
      const refreshed = await env.DB.prepare(
        `SELECT id, name, username, role, status, telegramChatId, hubCheckedAt
         FROM user
         WHERE id = ?1`,
      )
        .bind(subscriber.user_id)
        .first<{
          id: string;
          name: string;
          username: string | null;
          role: 'customer' | 'admin';
          status: 'active' | 'banned';
          telegramChatId: string | null;
          hubCheckedAt: number;
        }>();
      if (!refreshed) {
        return { status: 'unlinked', subscriber };
      }
      row = refreshed;
    } catch (error) {
      console.warn('Cannot refresh Telegram-linked user from hub', {
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (row.status === 'banned') {
    return { status: 'banned', subscriber };
  }

  return {
    status: 'active',
    subscriber,
    user: {
      id: row.id,
      name: row.name,
      username: row.username ?? '',
      role: row.role,
      telegramChatId: row.telegramChatId,
    },
  };
}

/**
 * Dọn các mã liên kết Telegram đã hết hạn hoặc đã dùng quá 24 giờ.
 */
export async function cleanupExpiredTelegramLinkTokens(
  db: D1Database,
  nowMs: number = Date.now(),
): Promise<void> {
  const cutoff = nowMs - 24 * 60 * 60 * 1000;
  await db
    .prepare('DELETE FROM telegram_link_tokens WHERE expires_at <= ?1 OR (consumed_at IS NOT NULL AND consumed_at <= ?1)')
    .bind(cutoff)
    .run();
}
