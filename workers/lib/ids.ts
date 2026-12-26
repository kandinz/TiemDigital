/**
 * Sinh mã định danh ngẫu nhiên an toàn cho các thực thể trong hệ thống.
 */
export function createId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return `${prefix}_${hex}`;
}

/**
 * Sinh mã hiển thị ngắn gọn (ví dụ mã đơn hàng hoặc mã ticket) dễ đọc cho khách và admin.
 */
export function createDisplayCode(prefix: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let code = '';
  for (const byte of bytes) {
    code += alphabet[byte % alphabet.length];
  }
  return `${prefix}-${code}`;
}

/**
 * Chuyển đổi mảng byte thành chuỗi Base64 tương thích cả Cloudflare Workers và Node.js.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Chuyển đổi chuỗi Base64 về mảng Uint8Array tương thích cả Cloudflare Workers và Node.js.
 */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
