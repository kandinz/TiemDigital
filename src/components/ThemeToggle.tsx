import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../lib/themeContext.tsx';

interface ThemeToggleProps {
  variant?: 'icon' | 'row';
  collapsed?: boolean;
}

/** Nút chuyển đổi giao diện Sáng / Tối dùng chung trên thanh đỉnh và thanh bên quản trị. */
export function ThemeToggle({ variant = 'icon', collapsed = false }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const label = isDark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
  const Icon = isDark ? Sun : Moon;

  if (variant === 'row') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        title={label}
        aria-label={label}
        className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-white ${
          collapsed ? 'justify-center px-2' : ''
        }`}
      >
        <Icon aria-hidden className="h-4.5 w-4.5 shrink-0 text-amber-500 dark:text-amber-300" />
        <span className={collapsed ? 'sr-only' : 'min-w-0 flex-1 truncate text-left'}>
          {isDark ? 'Giao diện sáng' : 'Giao diện tối'}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
      className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 transition-colors hover:border-cyan-500/50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-cyan-400/50 dark:hover:text-white"
    >
      <Icon aria-hidden className="h-4 w-4" />
    </button>
  );
}
