/** Địa chỉ mặc định của studio tạo ảnh & video AI TD Flow trong hệ sinh thái Tiệm Digital. */
export const DEFAULT_FLOW_APP_URL = 'https://tiemdigitalflow.pages.dev/';

/** Mô tả một ứng dụng trong menu chuyển đổi nhanh của hệ sinh thái. */
export interface EcosystemApp {
  id: 'store' | 'flow';
  name: string;
  shortName: string;
  badge?: string;
  description: string;
  url: string;
  external: boolean;
}

/** Kiểm tra và chuẩn hóa URL ứng dụng ngoài; chỉ chấp nhận http/https và tự fallback khi không hợp lệ. */
export function resolveExternalAppUrl(
  rawUrl: string | undefined,
  fallback: string = DEFAULT_FLOW_APP_URL,
): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

/** URL đang áp dụng cho nút chuyển nhanh sang TD Flow (ưu tiên biến môi trường VITE_FLOW_URL). */
export const FLOW_APP_URL = resolveExternalAppUrl(
  import.meta.env?.VITE_FLOW_URL,
  DEFAULT_FLOW_APP_URL,
);

/** Trả về danh sách ứng dụng hiển thị trong App Switcher cạnh logo. */
export function buildEcosystemApps(flowUrl: string = FLOW_APP_URL): readonly EcosystemApp[] {
  return [
    {
      id: 'store',
      name: 'Tiệm Digital',
      shortName: 'Cửa hàng',
      description: 'Tài khoản & key bản quyền số',
      url: '/',
      external: false,
    },
    {
      id: 'flow',
      name: 'Tạo video AI',
      shortName: 'TD Flow',
      badge: 'TD Flow',
      description: 'Studio tạo ảnh & video AI · Tặng 8 credit',
      url: resolveExternalAppUrl(flowUrl, DEFAULT_FLOW_APP_URL),
      external: true,
    },
  ];
}
