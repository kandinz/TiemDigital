import { isSafeInternalPath } from './checkoutUtils.ts';

const RETURN_TO_KEY = 'td.returnTo';
const TOPUP_RETURN_TO_KEY = 'td.topupReturnTo';
const RETURN_PATH_TTL_MS = 15 * 60 * 1000;

interface StoredReturnPath {
  path: string;
  savedAt: number;
}

function writeStoredPath(key: string, path: string, nowMs: number): void {
  if (!isSafeInternalPath(path)) return;
  try {
    const payload: StoredReturnPath = { path, savedAt: nowMs };
    window.sessionStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Bỏ qua khi trình duyệt chặn sessionStorage hoặc đang chạy ngoài môi trường DOM.
  }
}

function readStoredPath(key: string, nowMs: number): string | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredReturnPath>;
    if (
      typeof parsed?.path !== 'string' ||
      typeof parsed?.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      nowMs - parsed.savedAt > RETURN_PATH_TTL_MS ||
      parsed.savedAt > nowMs + 60_000 ||
      !isSafeInternalPath(parsed.path)
    ) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return parsed.path;
  } catch {
    return null;
  }
}

function consumeStoredPath(key: string, nowMs: number): string | null {
  const path = readStoredPath(key, nowMs);
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Bỏ qua khi không truy cập được sessionStorage.
  }
  return path;
}

/** Ghi nhớ đường dẫn sản phẩm/trang nội bộ trước khi chuyển sang đăng nhập. */
export function rememberReturnPath(path: string, nowMs: number = Date.now()): void {
  writeStoredPath(RETURN_TO_KEY, path, nowMs);
}

/** Đọc đường dẫn quay lại sau đăng nhập mà chưa xóa khỏi sessionStorage. */
export function peekReturnPath(nowMs: number = Date.now()): string | null {
  return readStoredPath(RETURN_TO_KEY, nowMs);
}

/** Lấy và xóa đường dẫn quay lại sau khi đăng nhập thành công. */
export function consumeReturnPath(nowMs: number = Date.now()): string | null {
  return consumeStoredPath(RETURN_TO_KEY, nowMs);
}

/** Ghi nhớ đường dẫn sản phẩm khi khách chuyển sang ví để nạp thêm tiền. */
export function rememberTopupReturnPath(path: string, nowMs: number = Date.now()): void {
  writeStoredPath(TOPUP_RETURN_TO_KEY, path, nowMs);
}

/** Đọc đường dẫn sản phẩm đang chờ sau khi nạp ví mà chưa xóa. */
export function peekTopupReturnPath(nowMs: number = Date.now()): string | null {
  return readStoredPath(TOPUP_RETURN_TO_KEY, nowMs);
}

/** Lấy và xóa đường dẫn sản phẩm sau khi khách quay lại từ trang ví. */
export function consumeTopupReturnPath(nowMs: number = Date.now()): string | null {
  return consumeStoredPath(TOPUP_RETURN_TO_KEY, nowMs);
}
