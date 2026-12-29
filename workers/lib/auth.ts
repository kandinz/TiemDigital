import type { Context, Next } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppEnv, Env } from '../types.ts';
import { claimHubCheck, findSessionUser, saveHubProfile, type UserRow } from '../services/users.ts';
import { fetchHubProfile, isHubReady } from './hub.ts';

/** Khác tên với cookie của trung tâm, vì trung tâm nằm ở /id của cùng tên miền. */
export const SESSION_COOKIE = 'td_shop_session';
/** Khóa tài khoản hoặc đổi mật khẩu ở trung tâm có hiệu lực ở web này chậm nhất sau khoảng này và một lần gọi. */
const HUB_CHECK_INTERVAL_MS = 5 * 60 * 1000;

/** Hỏi lại hồ sơ ở trung tâm; trung tâm không trả lời thì giữ nguyên phiên và lần sau hỏi tiếp. */
async function refreshFromHub(env: Env, user: UserRow, nowMs: number): Promise<void> {
  try {
    if (await claimHubCheck(env.DB, user, nowMs)) {
      await saveHubProfile(env.DB, await fetchHubProfile(env, user.id), nowMs);
    }
  } catch (error) {
    console.warn('Cannot refresh user from the hub', {
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Middleware phân giải phiên đăng nhập hiện tại từ cookie cho mọi request API.
 */
export async function attachSession(c: Context<AppEnv>, next: Next): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  const nowMs = Date.now();
  const row = token ? await findSessionUser(c.env.DB, token, nowMs) : null;
  if (row && isHubReady(c.env) && nowMs - row.hubCheckedAt >= HUB_CHECK_INTERVAL_MS) {
    c.executionCtx.waitUntil(refreshFromHub(c.env, row, nowMs));
  }
  c.set(
    'user',
    row && {
      id: row.id,
      name: row.name,
      username: row.username,
      role: row.role,
      telegramChatId: row.telegramChatId,
    },
  );
  await next();
}

/**
 * Middleware bắt buộc người dùng đã đăng nhập.
 */
export async function requireAuth(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  await next();
}

/**
 * Middleware bắt buộc quyền quản trị viên (admin).
 */
export async function requireAdmin(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (user.role !== 'admin') {
    return c.json({ error: 'Admin permission required' }, 403);
  }
  await next();
}
