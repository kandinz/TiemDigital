export const DEFAULT_USD_VND_RATE = 25_500;
export const DEFAULT_IDR_VND_RATE = 1.65;

/**
 * Ghép baseUrl nhà cung cấp và đường dẫn endpoint an toàn, tránh lặp tiền tố đường dẫn nếu baseUrl đã bao gồm nó.
 */
export function joinSupplierUrl(baseUrl: string, path: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  try {
    const parsedBase = new URL(cleanBase);
    const basePath = parsedBase.pathname.replace(/\/+$/, '');
    if (basePath && basePath !== '/' && cleanPath.startsWith(`${basePath}/`)) {
      return `${parsedBase.origin}${cleanPath}`;
    }
  } catch {
    // Fallback to direct join when baseUrl is not an absolute URL.
  }
  return `${cleanBase}${cleanPath}`;
}

/**
 * Quy đổi đơn giá hoặc số dư ngoại tệ (USD, USDT, IDR, VND) về số nguyên đồng VND.
 */
export function convertToVnd(
  amount: number,
  currency: string,
  usdVndRate: number = DEFAULT_USD_VND_RATE,
  idrVndRate: number = DEFAULT_IDR_VND_RATE,
): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  const normalized = currency.trim().toUpperCase();
  if (normalized === 'VND' || normalized === 'VNĐ') {
    return Math.round(amount);
  }
  if (normalized === 'IDR') {
    return Math.round(amount * idrVndRate);
  }
  return Math.round(amount * usdVndRate);
}

/**
 * Gọi HTTP tới API nhà cung cấp kèm timeout bảo vệ Worker không bị treo vô hạn.
 */
export async function fetchSupplierResponse(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gọi API nhà cung cấp và phân tích kết quả JSON, ném lỗi có ngữ cảnh khi status >= 400.
 */
export async function fetchSupplierJson(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<Record<string, unknown>> {
  const response = await fetchSupplierResponse(url, init, timeoutMs);
  const text = await response.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }
  if (!response.ok) {
    // Bỏ phần query: một số NCC nhận API key ở đó, còn thông báo lỗi thì được lưu và gửi đi nhiều nơi.
    throw new Error(`Supplier HTTP ${response.status} on ${url.split('?')[0]}`);
  }
  return (typeof parsed === 'object' && parsed !== null ? parsed : { data: parsed }) as Record<string, unknown>;
}

/**
 * Chuẩn hóa dữ liệu tài khoản/key/link trả về từ nhiều cấu trúc JSON NCC khác nhau thành mảng chuỗi.
 */
export function normalizeDeliveredPayloads(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }
  if (!Array.isArray(raw)) {
    if (typeof raw === 'object') {
      return [formatSingleDeliveredObject(raw as Record<string, unknown>)];
    }
    return [String(raw)];
  }
  return raw
    .map((entry) => {
      if (typeof entry === 'string') return entry.trim();
      if (entry && typeof entry === 'object') {
        return formatSingleDeliveredObject(entry as Record<string, unknown>);
      }
      return String(entry ?? '').trim();
    })
    .filter((entry) => entry.length > 0);
}

function formatSingleDeliveredObject(obj: Record<string, unknown>): string {
  if (obj.email && obj.password) {
    return `${String(obj.email)} | ${String(obj.password)}${obj.note ? ` | Note: ${String(obj.note)}` : ''}`;
  }
  if (obj.user && obj.password) {
    return `${String(obj.user)} | ${String(obj.password)}${obj.verifyEmail ? ` | 2FA/Mail: ${String(obj.verifyEmail)}` : ''}`;
  }
  const direct = obj.account ?? obj.key ?? obj.code ?? obj.data ?? obj.content ?? obj.value ?? obj.credential;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  return JSON.stringify(obj);
}
