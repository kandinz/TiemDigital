import { useEffect, useState } from 'react';
import { apiRequest } from './api.ts';

export interface SupportConfig {
  zaloUrl: string;
  telegramUrl: string;
  messengerUrl: string;
}

export interface ExternalSupportChannel {
  key: 'zalo' | 'telegram' | 'messenger';
  label: string;
  sub: string;
  href: string;
  tintClass: string;
}

export const EMPTY_SUPPORT: SupportConfig = {
  zaloUrl: '',
  telegramUrl: '',
  messengerUrl: '',
};

/** Chỉ chấp nhận đường dẫn http/https hợp lệ để tránh chèn giao thức không an toàn. */
export function isSafeExternalUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Làm sạch cấu hình liên hệ hỗ trợ, loại bỏ các đường dẫn rỗng hoặc không an toàn. */
export function sanitizeSupportConfig(raw?: Partial<SupportConfig> | null): SupportConfig {
  if (!raw) return EMPTY_SUPPORT;
  const zaloUrl = typeof raw.zaloUrl === 'string' && isSafeExternalUrl(raw.zaloUrl) ? raw.zaloUrl : '';
  const telegramUrl =
    typeof raw.telegramUrl === 'string' && isSafeExternalUrl(raw.telegramUrl) ? raw.telegramUrl : '';
  const messengerUrl =
    typeof raw.messengerUrl === 'string' && isSafeExternalUrl(raw.messengerUrl)
      ? raw.messengerUrl
      : '';
  return { zaloUrl, telegramUrl, messengerUrl };
}

/** Chuyển cấu hình hỗ trợ thành danh sách kênh liên hệ ngoài đã được xác thực URL. */
export function buildExternalSupportChannels(support: SupportConfig): ExternalSupportChannel[] {
  const safe = sanitizeSupportConfig(support);
  const channels: ExternalSupportChannel[] = [];
  if (safe.zaloUrl) {
    channels.push({
      key: 'zalo',
      label: 'Chat qua Zalo',
      sub: 'Phản hồi nhanh',
      href: safe.zaloUrl,
      tintClass: 'bg-sky-500/12 text-sky-600 dark:bg-sky-400/15 dark:text-sky-300',
    });
  }
  if (safe.telegramUrl) {
    channels.push({
      key: 'telegram',
      label: 'Nhắn Telegram',
      sub: 'Hỗ trợ trực tiếp',
      href: safe.telegramUrl,
      tintClass: 'bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300',
    });
  }
  if (safe.messengerUrl) {
    channels.push({
      key: 'messenger',
      label: 'Nhắn Messenger',
      sub: 'Qua Facebook',
      href: safe.messengerUrl,
      tintClass: 'bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300',
    });
  }
  return channels;
}

/** Tải cấu hình kênh hỗ trợ trực tuyến từ API hoặc dùng giá trị truyền sẵn cho kiểm thử/SSR. */
export function useSupportConfig(override?: SupportConfig): SupportConfig {
  const [support, setSupport] = useState<SupportConfig>(EMPTY_SUPPORT);

  useEffect(() => {
    if (override) return;
    let active = true;
    void apiRequest<{ support: SupportConfig }>('/api/catalog/support')
      .then((res) => {
        if (!active) return;
        setSupport(sanitizeSupportConfig(res?.support));
      })
      .catch(() => {
        if (active) setSupport(EMPTY_SUPPORT);
      });
    return () => {
      active = false;
    };
  }, [override]);

  return override ? sanitizeSupportConfig(override) : support;
}
