import { base64ToBytes, bytesToBase64 } from './ids.ts';

const ENCRYPTION_VERSION = 'v1';

/**
 * Tạo khóa CryptoKey AES-256-GCM từ biến DELIVERY_KEY thông qua băm SHA-256.
 */
async function deriveAesKey(deliveryKey: string): Promise<CryptoKey> {
  if (!deliveryKey || deliveryKey.trim().length < 16) {
    throw new Error('DELIVERY_KEY must be configured with at least 16 characters');
  }
  const encoded = new TextEncoder().encode(deliveryKey);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/**
 * Mã hóa chuỗi nhạy cảm (tài khoản/key giao hàng, API key NCC, mật khẩu Gmail) bằng AES-256-GCM.
 */
export async function encryptSecret(plaintext: string, deliveryKey: string): Promise<string> {
  const key = await deriveAesKey(deliveryKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertextBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const ciphertext = new Uint8Array(ciphertextBuffer);
  return `${ENCRYPTION_VERSION}:${bytesToBase64(iv)}:${bytesToBase64(ciphertext)}`;
}

/**
 * Giải mã chuỗi đã mã hóa theo định dạng v1:<iv_b64>:<ct_b64>; từ chối nếu sai khóa hoặc dữ liệu bị sửa đổi.
 */
export async function decryptSecret(payload: string, deliveryKey: string): Promise<string> {
  const parts = payload.split(':');
  if (parts.length !== 3 || parts[0] !== ENCRYPTION_VERSION) {
    throw new Error('Unsupported encrypted payload format');
  }
  const key = await deriveAesKey(deliveryKey);
  const iv = base64ToBytes(parts[1]);
  const ciphertext = base64ToBytes(parts[2]);
  const ivCopy = new Uint8Array(iv);
  const ctCopy = new Uint8Array(ciphertext);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivCopy },
    key,
    ctCopy,
  );
  return new TextDecoder().decode(plainBuffer);
}
