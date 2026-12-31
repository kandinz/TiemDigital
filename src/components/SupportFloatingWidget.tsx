import { useEffect, useRef, useState } from 'react';
import { Headset, LifeBuoy, MessageCircle, MessagesSquare, Send, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { Link, useRouter } from '../lib/router.tsx';

interface SupportConfig {
  zaloUrl: string;
  telegramUrl: string;
  messengerUrl: string;
}

const EMPTY_SUPPORT: SupportConfig = {
  zaloUrl: '',
  telegramUrl: '',
  messengerUrl: '',
};

/** Chỉ chấp nhận đường dẫn http/https hợp lệ để tránh chèn giao thức không an toàn. */
function isSafeExternalUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Nút hỗ trợ nổi góc dưới phải mở nhanh menu Zalo, Telegram, Messenger và Ticket. */
export function SupportFloatingWidget() {
  const { user } = useAuth();
  const { path } = useRouter();
  const [open, setOpen] = useState(false);
  const [support, setSupport] = useState<SupportConfig>(EMPTY_SUPPORT);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    void apiRequest<{ support: SupportConfig }>('/api/catalog/support')
      .then((res) => {
        if (!active || !res?.support) return;
        setSupport({
          zaloUrl: isSafeExternalUrl(res.support.zaloUrl) ? res.support.zaloUrl : '',
          telegramUrl: isSafeExternalUrl(res.support.telegramUrl) ? res.support.telegramUrl : '',
          messengerUrl: isSafeExternalUrl(res.support.messengerUrl) ? res.support.messengerUrl : '',
        });
      })
      .catch(() => {
        if (active) setSupport(EMPTY_SUPPORT);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const positionClass = path.startsWith('/products/')
    ? 'right-3.5 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] lg:right-6 lg:bottom-6'
    : path.startsWith('/pay/')
      ? 'right-3.5 bottom-[calc(1rem+env(safe-area-inset-bottom))] md:right-6 md:bottom-6'
      : 'right-3.5 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:right-6 md:bottom-6';

  const externalChannels = [
    support.zaloUrl
      ? {
          key: 'zalo',
          label: 'Chat qua Zalo',
          sub: 'Phản hồi nhanh',
          href: support.zaloUrl,
          icon: MessageCircle,
          tintClass: 'bg-sky-500/12 text-sky-600 dark:bg-sky-400/15 dark:text-sky-300',
        }
      : null,
    support.telegramUrl
      ? {
          key: 'telegram',
          label: 'Nhắn Telegram',
          sub: 'Hỗ trợ trực tiếp',
          href: support.telegramUrl,
          icon: Send,
          tintClass: 'bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300',
        }
      : null,
    support.messengerUrl
      ? {
          key: 'messenger',
          label: 'Nhắn Messenger',
          sub: 'Qua Facebook',
          href: support.messengerUrl,
          icon: MessagesSquare,
          tintClass: 'bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300',
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <div
      ref={containerRef}
      className={`fixed z-40 flex flex-col items-end gap-2.5 ${positionClass}`}
    >
      {open && (
        <div
          role="dialog"
          aria-label="Kênh hỗ trợ trực tuyến"
          className="w-64 overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xl shadow-zinc-950/10 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/40"
        >
          <div className="border-b border-zinc-200/80 bg-zinc-50/80 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              Hỗ trợ trực tuyến
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Chọn kênh liên hệ nhanh</p>
          </div>

          <div className="space-y-1 p-2">
            {externalChannels.map((channel) => {
              const Icon = channel.icon;
              return (
                <a
                  key={channel.key}
                  href={channel.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${channel.tintClass}`}
                  >
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-zinc-950 dark:text-zinc-100">
                      {channel.label}
                    </span>
                    <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                      {channel.sub}
                    </span>
                  </span>
                </a>
              );
            })}

            <Link
              to={user ? '/tickets' : '/auth'}
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300">
                <LifeBuoy className="h-4.5 w-4.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-zinc-950 dark:text-zinc-100">
                  {user ? 'Gửi Ticket hỗ trợ' : 'Đăng nhập gửi Ticket'}
                </span>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                  Bảo hành &amp; tra cứu đơn
                </span>
              </span>
            </Link>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Hỗ trợ trực tuyến"
        aria-expanded={open}
        title="Hỗ trợ trực tuyến"
        className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-cyan-600 text-white shadow-lg shadow-cyan-600/30 ring-2 ring-white/80 transition-transform hover:scale-105 hover:bg-cyan-700 active:scale-95 md:h-13 md:w-13 dark:bg-cyan-400 dark:text-zinc-950 dark:shadow-cyan-400/25 dark:ring-zinc-950/80 dark:hover:bg-cyan-300"
      >
        {open ? <X className="h-5 w-5" /> : <Headset className="h-5 w-5" />}
      </button>
    </div>
  );
}
