import type { NamABankPublicConfig, NamABankSecretConfig } from '../types.ts';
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
 * Lưu cấu hình không nhạy cảm vào bảng system_settings.
 */
export async function setSetting(
  db: D1Database,
  key: string,
  value: unknown,
  updatedBy: string | null,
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
 * Lưu cấu hình nhạy cảm (mật khẩu ứng dụng Gmail, khóa API) đã mã hóa AES-256-GCM vào system_settings.
 */
export async function setEncryptedSetting(
  db: D1Database,
  key: string,
  value: unknown,
  deliveryKey: string,
  updatedBy: string | null,
  nowMs: number = Date.now(),
): Promise<void> {
  const ciphertext = await encryptSecret(JSON.stringify(value), deliveryKey);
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
    .bind(key, JSON.stringify({ ciphertext }), updatedBy, nowMs)
    .run();
}

/**
 * Giải mã cấu hình nhạy cảm đã lưu trong system_settings; trả về null nếu chưa thiết lập.
 */
export async function getEncryptedSetting<T>(
  db: D1Database,
  key: string,
  deliveryKey: string,
): Promise<T | null> {
  const row = await db
    .prepare('SELECT value_json, is_encrypted FROM system_settings WHERE key = ?1')
    .bind(key)
    .first<{ value_json: string; is_encrypted: number }>();
  if (!row || row.is_encrypted !== 1) {
    return null;
  }
  const parsed = JSON.parse(row.value_json) as { ciphertext: string };
  const plaintext = await decryptSecret(parsed.ciphertext, deliveryKey);
  return JSON.parse(plaintext) as T;
}

export const DEFAULT_NAMABANK_PUBLIC: NamABankPublicConfig = {
  bankCode: '970428',
  bankName: 'Nam A Bank',
  accountNumber: '0000000000',
  accountName: 'CHU TAI KHOAN SHOP',
  expectedSenderDomains: ['namabank.com.vn'],
  lastFourDigits: '0000',
};

/**
 * Lấy cấu hình hiển thị tài khoản Nam A Bank dùng để sinh mã VietQR và đối soát tên chủ TK.
 */
export async function getNamABankPublicConfig(db: D1Database): Promise<NamABankPublicConfig> {
  return getSetting<NamABankPublicConfig>(db, 'payment.namabank_public', DEFAULT_NAMABANK_PUBLIC);
}

/**
 * Lấy thông tin đăng nhập Gmail IMAP đã mã hóa từ D1 (chỉ dùng phía backend Worker).
 */
export async function getNamABankSecretConfig(
  db: D1Database,
  deliveryKey: string,
): Promise<NamABankSecretConfig | null> {
  return getEncryptedSetting<NamABankSecretConfig>(db, 'payment.namabank_gmail_secret', deliveryKey);
}
