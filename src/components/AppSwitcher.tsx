import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Clapperboard, Send } from 'lucide-react';
import { buildEcosystemApps, FLOW_APP_URL, TELEGRAM_BOT_APP_URL } from '../lib/externalApps.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { useTelegramBotConfig } from '../lib/support.ts';

interface AppSwitcherProps {
  defaultOpen?: boolean;
  flowUrl?: string;
  telegramUrl?: string;
  onOpenChange?: (open: boolean) => void;
}

/** Nút chuyển đổi nhanh giữa Tiệm Digital, TD Flow và bot Telegram ngay cạnh logo. */
export function AppSwitcher({
  defaultOpen = false,
  flowUrl = FLOW_APP_URL,
  telegramUrl,
  onOpenChange,
}: AppSwitcherProps) {
  const { path } = useRouter();
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const prevPathRef = useRef(path);
  const [open, setOpen] = useState(defaultOpen);

  const updateOpen = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (prevPathRef.current !== path) {
      prevPathRef.current = path;
      setOpen(false);
      onOpenChange?.(false);
    }
  }, [path, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        updateOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        updateOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const telegramBot = useTelegramBotConfig(telegramUrl);
  const effectiveTelegramUrl =
    telegramUrl !== undefined ? telegramBot.url : telegramBot.url || TELEGRAM_BOT_APP_URL;
  const apps = buildEcosystemApps(flowUrl, effectiveTelegramUrl);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label="Chuyển đổi ứng dụng — Tạo video AI (TD Flow)"
        title="Chuyển nhanh sang TD Flow — Tạo video AI"
        onClick={() => updateOpen(!open)}
        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-cyan-500/25 bg-gradient-to-r from-cyan-500/10 via-sky-500/10 to-violet-500/10 px-2 text-xs font-semibold text-zinc-800 transition-colors hover:border-cyan-500/50 hover:from-cyan-500/15 hover:to-violet-500/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:h-9 sm:px-2.5 dark:border-cyan-400/25 dark:from-cyan-400/12 dark:via-sky-400/10 dark:to-violet-400/15 dark:text-zinc-100 dark:hover:border-cyan-400/50"
      >
        <Clapperboard aria-hidden className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-300" />
        <span className="hidden whitespace-nowrap lg:inline">Tạo video AI</span>
        <span className="hidden whitespace-nowrap min-[420px]:inline lg:hidden">TD Flow</span>
        <ChevronDown
          aria-hidden
          className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-150 dark:text-zinc-400 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Chuyển đổi ứng dụng Tiệm Digital"
          className="fixed inset-x-3.5 top-[calc(3.5rem+0.375rem+env(safe-area-inset-top))] z-50 overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xl shadow-zinc-950/10 sm:absolute sm:inset-x-auto sm:left-0 sm:top-[calc(100%+0.5rem)] sm:w-80 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/50"
        >
          <div className="border-b border-zinc-200/80 bg-zinc-50/80 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950/60">
            <p className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              Hệ sinh thái Tiệm Digital
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              Dùng chung một tài khoản Hub
            </p>
          </div>

          <div className="space-y-1.5 p-2">
            {apps.map((app) => {
              if (!app.external) {
                return (
                  <Link
                    key={app.id}
                    to={app.url}
                    role="menuitem"
                    onClick={() => updateOpen(false)}
                    className="flex items-center gap-3 rounded-xl bg-cyan-500/8 px-2.5 py-2.5 ring-1 ring-inset ring-cyan-500/20 transition-colors hover:bg-cyan-500/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:bg-cyan-400/10 dark:ring-cyan-400/20 dark:hover:bg-cyan-400/14"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-950 p-0.5 shadow-sm ring-1 ring-black/10 dark:ring-white/15">
                      <img
                        src="/logo.png"
                        alt="Tiệm Digital"
                        width={36}
                        height={36}
                        className="h-9 w-9 rounded-[10px] object-contain"
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                          {app.name}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-cyan-700 dark:bg-cyan-400/20 dark:text-cyan-300">
                          <Check aria-hidden className="h-2.5 w-2.5" />
                          Đang mở
                        </span>
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                        {app.description}
                      </span>
                    </span>
                  </Link>
                );
              }

              const isTelegram = app.id === 'telegram';
              const iconBoxClass = isTelegram
                ? 'bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-sm ring-1 ring-black/5 dark:from-sky-400 dark:to-blue-500 dark:text-zinc-950 dark:ring-white/10'
                : 'bg-gradient-to-br from-cyan-500 via-sky-500 to-violet-500 text-white shadow-sm ring-1 ring-black/5 dark:from-cyan-400 dark:via-sky-400 dark:to-violet-400 dark:text-zinc-950 dark:ring-white/10';
              const badgeClass = isTelegram
                ? 'bg-sky-500/12 text-sky-700 ring-sky-500/20 dark:bg-sky-400/15 dark:text-sky-300 dark:ring-sky-400/25'
                : 'bg-gradient-to-r from-cyan-500/12 to-violet-500/12 text-cyan-700 ring-cyan-500/20 dark:from-cyan-400/15 dark:to-violet-400/15 dark:text-cyan-300 dark:ring-cyan-400/25';
              const arrowHoverClass = isTelegram
                ? 'group-hover:text-sky-600 dark:group-hover:text-sky-300'
                : 'group-hover:text-cyan-600 dark:group-hover:text-cyan-300';

              return (
                <a
                  key={app.id}
                  href={app.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  role="menuitem"
                  onClick={() => updateOpen(false)}
                  className="group flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:hover:bg-white/[0.06]"
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconBoxClass}`}>
                    {isTelegram ? (
                      <Send aria-hidden className="h-5 w-5" />
                    ) : (
                      <Clapperboard aria-hidden className="h-5 w-5" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        {app.name}
                      </span>
                      {app.badge && (
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ring-1 ring-inset ${badgeClass}`}
                        >
                          {app.badge}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                      {app.description}
                    </span>
                  </span>
                  <ArrowUpRight
                    aria-hidden
                    className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 dark:text-zinc-500 ${arrowHoverClass}`}
                  />
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
