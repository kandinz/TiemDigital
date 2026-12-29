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
