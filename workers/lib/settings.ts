import { decryptSecret, encryptSecret } from './crypto.ts';

/**
 * Đọc cấu hình JSON từ bảng system_settings kèm giá trị mặc định an toàn.
 */
export async function getSetting<T>(
  db: D1Database,
  key: string,
  fallback: T,
): Promise<T> {
  const row = await db
    .prepare('SELECT value_json FROM system_settings WHERE key = ?1')
    .bind(key)
    .first<{ value_json: string }>();
  if (!row) {
    return fallback;
  }
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

/**
 * Lưu cấu hình JSON không mã hóa vào bảng system_settings (thêm mới hoặc cập nhật).
 */
export async function setSetting(
  db: D1Database,
  key: string,
  value: unknown,
  updatedBy: string | null = null,
  nowMs: number = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO system_settings (key, value_json, is_encrypted, updated_by, updated_at)
       VALUES (?1, ?2, 0, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         is_encrypted = 0,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(value), updatedBy, nowMs)
    .run();
}

/**
 * Đọc và giải mã giá trị bí mật được lưu trong system_settings bằng AES-256-GCM.
 */
export async function getEncryptedSetting(
  db: D1Database,
  key: string,
  deliveryKey: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT value_json, is_encrypted FROM system_settings WHERE key = ?1')
    .bind(key)
    .first<{ value_json: string; is_encrypted: number }>();
  if (!row || row.is_encrypted !== 1) {
    return null;
  }
  try {
    const parsed = JSON.parse(row.value_json);
    if (typeof parsed !== 'string' || !parsed) {
      return null;
    }
    return await decryptSecret(parsed, deliveryKey);
  } catch {
    return null;
  }
}

/**
 * Mã hóa giá trị bí mật bằng AES-256-GCM rồi lưu vào system_settings với cờ is_encrypted = 1.
 */
export async function setEncryptedSetting(
  db: D1Database,
  key: string,
  plaintext: string,
  deliveryKey: string,
  updatedBy: string | null = null,
  nowMs: number = Date.now(),
): Promise<void> {
  const encrypted = await encryptSecret(plaintext, deliveryKey);
  await db
    .prepare(
      `INSERT INTO system_settings (key, value_json, is_encrypted, updated_by, updated_at)
       VALUES (?1, ?2, 1, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         is_encrypted = 1,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(encrypted), updatedBy, nowMs)
    .run();
}

/**
 * Xóa một khóa cấu hình khỏi bảng system_settings.
 */
export async function deleteSetting(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM system_settings WHERE key = ?1').bind(key).run();
}
