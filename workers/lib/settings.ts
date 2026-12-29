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
