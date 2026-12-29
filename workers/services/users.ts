import { createHash } from 'node:crypto';
import type { SessionUser } from '../types.ts';
import type { HubProfile } from '../lib/hub.ts';
import { createId } from '../lib/ids.ts';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface UserRow extends SessionUser {
  hubCheckedAt: number;
}

/** Bảng session chỉ giữ giá trị băm, nên lộ database cũng không dùng được phiên của ai. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Ghi hồ sơ mới nhất của trung tâm vào web này, tạo người dùng khi họ tới lần đầu. Mật khẩu đã đổi hoặc tài khoản bị khóa
 * từ lần trước thì mọi phiên cũ bị thu hồi; hồ sơ cũ hơn bản đang có thì bỏ qua.
 */
export async function saveHubProfile(db: D1Database, profile: HubProfile, nowMs: number): Promise<void> {
  const { sub: id, preferred_username: username, status, auth_version: version } = profile;
  const role = profile.role === 'admin' ? 'admin' : 'customer';
  await db.batch([
    db
      .prepare(
        `INSERT INTO user (id, name, email, username, role, status, hubAuthVersion, hubCheckedAt, createdAt, updatedAt)
         VALUES (?1, ?2, ?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(id, username, role, status, version, nowMs),
    db
      .prepare(
        `DELETE FROM session
         WHERE userId = ?1 AND EXISTS (SELECT 1 FROM user WHERE id = ?1 AND hubAuthVersion < ?2)`,
      )
      .bind(id, version),
    db
      .prepare(
        `UPDATE user SET role = ?2, status = ?3, hubAuthVersion = ?4, hubCheckedAt = ?5
         WHERE id = ?1 AND hubAuthVersion <= ?4`,
      )
      .bind(id, role, status, version, nowMs),
  ]);
}

/** Kiểm tra người dùng đã từng vào web này hay chưa. */
export async function userExists(db: D1Database, id: string): Promise<boolean> {
  return (await db.prepare('SELECT 1 FROM user WHERE id = ?1').bind(id).first()) !== null;
}

/** Giành lượt hỏi lại trung tâm về một người dùng; trả false khi yêu cầu khác vừa giành trước. */
export async function claimHubCheck(db: D1Database, user: UserRow, nowMs: number): Promise<boolean> {
  const claimed = await db
    .prepare('UPDATE user SET hubCheckedAt = ?1 WHERE id = ?2 AND hubCheckedAt = ?3 RETURNING id')
    .bind(nowMs, user.id, user.hubCheckedAt)
    .first();
  return claimed !== null;
}

/** Mở phiên đăng nhập mới cho `token`. */
export async function createSession(db: D1Database, token: string, userId: string, nowMs: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
    )
    .bind(createId('ses'), hashToken(token), userId, nowMs + SESSION_TTL_MS, nowMs)
    .run();
}

/** Người dùng của phiên còn hạn; null khi phiên không còn hoặc tài khoản đang bị khóa. */
export async function findSessionUser(db: D1Database, token: string, nowMs: number): Promise<UserRow | null> {
  return db
    .prepare(
      `SELECT u.id, u.name, u.username, u.role, u.telegramChatId, u.hubCheckedAt
       FROM session s
       JOIN user u ON u.id = s.userId
       WHERE s.token = ?1 AND s.expiresAt > ?2 AND u.status = 'active'`,
    )
    .bind(hashToken(token), nowMs)
    .first<UserRow>();
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare('DELETE FROM session WHERE token = ?1').bind(hashToken(token)).run();
}

export async function deleteExpiredSessions(db: D1Database, nowMs: number): Promise<void> {
  await db.prepare('DELETE FROM session WHERE expiresAt <= ?1').bind(nowMs).run();
}
