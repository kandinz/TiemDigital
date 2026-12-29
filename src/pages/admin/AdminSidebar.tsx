import { ArrowUpRight, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { ThemeToggle } from '../../components/ThemeToggle.tsx';
import { Link, useRouter } from '../../lib/router.tsx';
import {
  ADMIN_NAV_GROUPS,
  describeAdminBadges,
  type AdminBadgeSnapshot,
} from './adminNav.ts';
import { BADGE_CLASSES, DOT_CLASSES } from './adminParts.tsx';

const ROW_CLASS =
  'relative flex min-h-[40px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-500';
const IDLE_CLASS =
  'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-white';

interface AdminSidebarProps {
  snapshot: AdminBadgeSnapshot | undefined;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onNavigate?: () => void;
  onOpenCommand?: () => void;
  onCloseDrawer?: () => void;
}

/** Cột trái điều hướng quản trị theo phong cách TD Flow, có tìm nhanh, badge động và chuyển sáng/tối. */
export function AdminSidebar({
  snapshot,
  collapsed = false,
  onToggleCollapsed,
  onNavigate,
  onOpenCommand,
  onCloseDrawer,
}: AdminSidebarProps) {
  const { path } = useRouter();
  const badges = snapshot ? describeAdminBadges(snapshot) : {};
  const labelClass = collapsed ? 'sr-only' : 'min-w-0 flex-1 truncate text-left';

  return (
    <div className="flex h-full flex-col bg-white dark:bg-zinc-950">
      <div
        className={`flex h-16 shrink-0 items-center ${
          collapsed ? 'justify-center' : onCloseDrawer ? 'justify-between gap-2 pl-4 pr-2.5' : 'px-5'
        }`}
      >
        <BrandLogo compact={collapsed} subtitle="Admin Console" to="/admin" onClick={onNavigate} />
        {onCloseDrawer && (
          <button
            type="button"
            aria-label="Đóng menu"
            onClick={onCloseDrawer}
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X aria-hidden className="h-5 w-5" />
          </button>
        )}
      </div>

      {onOpenCommand && (
        <div className="shrink-0 px-3 pb-3">
          {collapsed ? (
            <button
              type="button"
              aria-label="Tìm nhanh trang quản trị"
              title="Tìm nhanh (Ctrl K)"
              onClick={onOpenCommand}
              className="flex h-10 w-full cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-500 transition-colors hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-800/90 dark:bg-zinc-900/70 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
            >
              <Search aria-hidden className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Tìm nhanh trang quản trị"
              onClick={onOpenCommand}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-500 transition-colors hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800/90 dark:bg-zinc-900/70 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
            >
              <Search aria-hidden className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-left">Tìm nhanh...</span>
              <kbd className="hidden rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-sans text-[10px] font-medium text-zinc-500 md:inline-block dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
                Ctrl K
              </kbd>
            </button>
          )}
        </div>
      )}

      <nav aria-label="Quản trị" className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-1">
        {ADMIN_NAV_GROUPS.map(({ label: group, items }) => (
          <div key={group ?? 'home'} role="group" aria-label={group} className={group ? 'mt-4' : ''}>
            {group &&
              (collapsed ? (
                <hr className="mx-2 mb-3 border-zinc-200 dark:border-zinc-800" />
              ) : (
                <p
                  aria-hidden
                  className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500"
                >
                  {group}
                </p>
              ))}
            {items.map(({ to, label, icon: Icon }) => {
              const isActive = to === '/admin' ? path === '/admin' : path === to || path.startsWith(`${to}/`);
              const badge = badges[to];
              return (
                <Link
                  key={to}
                  to={to}
                  title={[collapsed && label, badge?.hint].filter(Boolean).join(', ') || undefined}
                  onClick={onNavigate}
                  className={`${ROW_CLASS} mb-0.5 ${
                    isActive
                      ? 'bg-cyan-500/10 text-zinc-950 ring-1 ring-inset ring-cyan-500/20 dark:bg-white/[0.08] dark:text-white dark:ring-white/10'
                      : IDLE_CLASS
                  } ${collapsed ? 'justify-center px-2' : ''}`}
                >
                  {isActive && (
                    <span
                      aria-hidden
                      className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-cyan-600 dark:bg-cyan-400"
                    />
                  )}
                  <span className="relative shrink-0">
                    <Icon
                      aria-hidden
                      className={`h-4.5 w-4.5 ${
                        isActive ? 'text-cyan-600 dark:text-cyan-400' : 'text-zinc-400'
                      }`}
                    />
                    {collapsed && badge && (
                      <span
                        aria-hidden
                        className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-zinc-950 ${DOT_CLASSES[badge.tone]}`}
                      />
                    )}
                  </span>
                  <span className={labelClass}>{label}</span>
                  {!collapsed &&
                    badge &&
                    (badge.text ? (
                      <span
                        aria-hidden
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${BADGE_CLASSES[badge.tone]}`}
                      >
                        {badge.text}
                      </span>
                    ) : (
                      <span
                        aria-hidden
                        className={`mr-1 h-2 w-2 shrink-0 rounded-full ${DOT_CLASSES[badge.tone]}`}
                      />
                    ))}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="shrink-0 space-y-0.5 border-t border-zinc-200/80 p-3 dark:border-zinc-800/80">
        <ThemeToggle variant="row" collapsed={collapsed} />
        <Link
          to="/"
          title={collapsed ? 'Về cửa hàng' : undefined}
          onClick={onNavigate}
          className={`${ROW_CLASS} ${IDLE_CLASS} ${collapsed ? 'justify-center px-2' : ''}`}
        >
          <ArrowUpRight aria-hidden className="h-4.5 w-4.5 shrink-0 text-zinc-400" />
          <span className={labelClass}>Về cửa hàng</span>
        </Link>
        {onToggleCollapsed && (
          <button
            type="button"
            title={collapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
            className={`${ROW_CLASS} ${IDLE_CLASS} w-full cursor-pointer ${collapsed ? 'justify-center px-2' : ''}`}
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden className="h-4.5 w-4.5 shrink-0 text-zinc-400" />
            ) : (
              <PanelLeftClose aria-hidden className="h-4.5 w-4.5 shrink-0 text-zinc-400" />
            )}
            <span className={labelClass}>{collapsed ? 'Mở rộng menu' : 'Thu gọn menu'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
