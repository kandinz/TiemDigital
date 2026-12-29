import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { dismissToast, useToasts } from '../lib/toast.ts';

/** Vùng hiển thị thông báo nổi toàn ứng dụng, tương thích giao diện sáng/tối. */
export function Toaster() {
  const toasts = useToasts();
  if (toasts.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(4.25rem+env(safe-area-inset-top))] z-[80] flex flex-col items-center gap-2 px-3 sm:top-20 sm:px-4"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.tone === 'error' ? AlertCircle : toast.tone === 'success' ? CheckCircle2 : Info;
        const toneClass =
          toast.tone === 'error'
            ? 'border-red-500/30 bg-red-50 text-red-900 dark:bg-red-950/95 dark:text-red-100'
            : toast.tone === 'success'
              ? 'border-emerald-500/30 bg-white text-zinc-900 dark:border-emerald-400/30 dark:bg-zinc-900 dark:text-zinc-100'
              : 'border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
        const iconClass =
          toast.tone === 'error'
            ? 'text-red-600 dark:text-red-400'
            : toast.tone === 'success'
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-cyan-600 dark:text-cyan-400';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex max-w-full items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm shadow-xl shadow-black/15 backdrop-blur-md sm:max-w-md dark:shadow-black/50 ${toneClass}`}
          >
            <Icon aria-hidden className={`h-4 w-4 shrink-0 ${iconClass}`} />
            <span className="min-w-0 break-words font-medium">{toast.message}</span>
            <button
              type="button"
              aria-label="Đóng thông báo"
              onClick={() => dismissToast(toast.id)}
              className="ml-1 shrink-0 rounded-lg p-0.5 text-zinc-400 hover:bg-black/5 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
