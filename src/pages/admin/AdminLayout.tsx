import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, Search } from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { ThemeToggle } from '../../components/ThemeToggle.tsx';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../lib/authContext.tsx';
import { formatNumber } from '../../lib/format.ts';
import { Link, useRouter } from '../../lib/router.tsx';
import { AdminCommandPalette } from './AdminCommandPalette.tsx';
import { AdminSidebar } from './AdminSidebar.tsx';
import {
  describeAdminBadges,
  hasSecondaryBadge,
  MOBILE_PRIMARY_TABS,
  resolveAdminRouteTitle,
  type AdminBadgeSnapshot,
} from './adminNav.ts';
import { DOT_CLASSES, type AdminAlertItem } from './adminParts.tsx';

const COLLAPSED_KEY = 'td.admin.sidebar-collapsed';

interface AdminContextValue {
  refreshBadges: () => Promise<void>;
}

const AdminContext = createContext<AdminContextValue>({
  refreshBadges: async () => {},
});

export function useAdminContext() {
  return useContext(AdminContext);
}

function readCollapsed(): boolean {
  try {
    const saved = window.localStorage.getItem(COLLAPSED_KEY);
    return saved === null ? window.innerWidth < 1024 : saved === '1';
  } catch {
    return false;
  }
}

/** Kiểm tra tọa độ con trỏ có nằm ngoài khung ngăn kéo (tức là trên vùng nền mờ) hay không. */
function isOutsideDialogRect(dialog: HTMLDialogElement, clientX: number, clientY: number): boolean {
  const rect = dialog.getBoundingClientRect();
  return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
}

/** Khung tổng thể khu quản trị: thanh bên thu gọn trên PC, ngăn kéo + thanh đỉnh + tab đáy trên di động. */
export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { path, navigate } = useRouter();
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const drawerBackdropDownRef = useRef(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [commandOpen, setCommandOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<AdminBadgeSnapshot | undefined>(undefined);

  const refreshBadges = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    try {
      const res = await apiRequest<{
        alerts?: AdminAlertItem[];
        metrics: { openTicketsTotal?: number; pausedProducts?: number };
        summary?: {
          lowStockProducts?: number;
          totalSuppliers?: number;
          activeSuppliers?: number;
          lowBalanceSuppliers?: number;
          pendingOrders?: number;
          uncertainPurchases?: number;
        };
      }>('/api/admin/dashboard?period=day');
      setSnapshot({
        alerts: res.alerts ?? [],
        openTicketsTotal: res.metrics.openTicketsTotal ?? 0,
        pausedProducts: res.metrics.pausedProducts ?? 0,
        lowStockProducts: res.summary?.lowStockProducts ?? 0,
        totalSuppliers: res.summary?.totalSuppliers ?? 0,
        activeSuppliers: res.summary?.activeSuppliers ?? 0,
        lowBalanceSuppliers: res.summary?.lowBalanceSuppliers ?? 0,
        pendingOrders: res.summary?.pendingOrders ?? 0,
        uncertainPurchases: res.summary?.uncertainPurchases ?? 0,
      });
    } catch {
      // Ignore badge polling error.
    }
  }, [user]);

  useEffect(() => {
    void refreshBadges();
  }, [refreshBadges, path]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        drawerRef.current?.close?.();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const badges = useMemo(() => (snapshot ? describeAdminBadges(snapshot) : {}), [snapshot]);
  const alertCount = snapshot?.alerts.length ?? 0;
  const secondaryTone = hasSecondaryBadge(badges);
  const pageTitle = resolveAdminRouteTitle(path);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors.
    }
  };

  const openDrawer = () => {
    const drawer = drawerRef.current;
    if (drawer?.showModal) drawer.showModal();
    else drawer?.setAttribute('open', '');
  };

  const closeDrawer = () => {
    const drawer = drawerRef.current;
    if (drawer?.close) drawer.close();
    else drawer?.removeAttribute('open');
  };

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        Đang kiểm tra quyền quản trị...
      </div>
    );
  }

  if (!user || user.role !== 'admin') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-4 dark:bg-zinc-950">
        <div className="card-surface w-full max-w-md space-y-4 p-8 text-center">
          <div className="flex justify-center">
            <BrandLogo to="/" />
          </div>
          <h1 className="text-lg font-bold text-zinc-950 dark:text-zinc-100">Không có quyền truy cập</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Khu vực này chỉ dành cho tài khoản quản trị viên.
          </p>
          <div className="flex justify-center gap-2">
            <Link to="/" className="btn-secondary px-4 py-2 text-sm">
              Về cửa hàng
            </Link>
            {!user && (
              <Link to="/auth" className="btn-primary px-4 py-2 text-sm">
                Đăng nhập
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <AdminContext.Provider value={{ refreshBadges }}>
      <div className="min-h-dvh bg-slate-50 text-zinc-950 md:flex dark:bg-zinc-950 dark:text-zinc-100">
        <aside
          className={`sticky top-0 hidden h-dvh shrink-0 border-r border-zinc-200/85 bg-white transition-[width] duration-200 md:block dark:border-zinc-800/80 dark:bg-zinc-950 ${
            collapsed ? 'w-18' : 'w-64'
          }`}
        >
          <AdminSidebar
            snapshot={snapshot}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
            onOpenCommand={() => setCommandOpen(true)}
          />
        </aside>

        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-zinc-200/85 bg-white/90 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 backdrop-blur-xl md:hidden dark:border-zinc-800/80 dark:bg-zinc-950/92">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label={alertCount > 0 ? `Mở menu, ${alertCount} cảnh báo` : 'Mở menu'}
              onClick={openDrawer}
              className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
            >
              <Menu aria-hidden className="h-5 w-5" />
              {alertCount > 0 && (
                <span
                  aria-hidden
                  className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-zinc-950"
                />
              )}
            </button>
            <BrandLogo compact to="/admin" />
            <span aria-hidden className="h-5 w-px shrink-0 bg-zinc-200 dark:bg-zinc-800" />
            <span className="min-w-0 truncate text-sm font-semibold tracking-tight">{pageTitle}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {alertCount > 0 && (
              <button
                type="button"
                aria-label={`Xem ${alertCount} cảnh báo`}
                onClick={() => navigate('/admin')}
                className="font-mono-num inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
              >
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 rounded-full ${
                    snapshot?.alerts.some((a) => a.level === 'critical') ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                />
                {alertCount}
              </button>
            )}
            <button
              type="button"
              aria-label="Tìm nhanh trang quản trị"
              onClick={() => setCommandOpen(true)}
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
            >
              <Search aria-hidden className="h-4.5 w-4.5" />
            </button>
            <ThemeToggle />
          </div>
        </header>

        <dialog
          ref={drawerRef}
          aria-label="Menu quản trị"
          onPointerDown={(e) => {
            drawerBackdropDownRef.current =
              e.target === e.currentTarget &&
              (e.pointerType !== 'mouse' || e.button === 0) &&
              isOutsideDialogRect(e.currentTarget, e.clientX, e.clientY);
          }}
          onPointerCancel={() => {
            drawerBackdropDownRef.current = false;
          }}
          onClick={(e) => {
            const startedOnBackdrop = drawerBackdropDownRef.current;
            drawerBackdropDownRef.current = false;
            if (
              startedOnBackdrop &&
              e.detail > 0 &&
              e.target === e.currentTarget &&
              isOutsideDialogRect(e.currentTarget, e.clientX, e.clientY)
            ) {
              closeDrawer();
            }
          }}
          className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-zinc-200 bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-zinc-950 shadow-2xl backdrop:bg-black/60 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:backdrop:bg-black/75"
        >
          <AdminSidebar
            snapshot={snapshot}
            onNavigate={closeDrawer}
            onCloseDrawer={closeDrawer}
            onOpenCommand={() => {
              closeDrawer();
              setCommandOpen(true);
            }}
          />
        </dialog>

        <main className="min-w-0 flex-1">
          <div className="mx-auto max-w-[1600px] px-3.5 pt-4 pb-24 sm:px-6 md:py-7 lg:px-8">
            {children}
          </div>
        </main>

        <nav
          aria-label="Điều hướng nhanh"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/85 bg-white/92 px-1 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] backdrop-blur-xl md:hidden dark:border-zinc-800/85 dark:bg-zinc-950/92"
        >
          <div className="grid grid-cols-5 items-stretch gap-0.5">
            {MOBILE_PRIMARY_TABS.map(({ to, label, icon: Icon }) => {
              const isActive = to === '/admin' ? path === '/admin' : path.startsWith(to);
              const badge = badges[to];
              const badgeText =
                to === '/admin' && alertCount > 0
                  ? String(alertCount)
                  : to === '/admin/tickets' && (snapshot?.openTicketsTotal ?? 0) > 0
                    ? formatNumber(snapshot?.openTicketsTotal ?? 0)
                    : to === '/admin/orders' && (snapshot?.pendingOrders ?? 0) > 0
                      ? formatNumber(snapshot?.pendingOrders ?? 0)
                      : null;
              return (
                <Link
                  key={to}
                  to={to}
                  className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-medium transition-colors ${
                    isActive
                      ? 'bg-cyan-500/10 text-cyan-700 dark:bg-white/[0.08] dark:text-cyan-300'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  <span className="relative">
                    <Icon aria-hidden className="h-5 w-5" />
                    {badge && badgeText && (
                      <span
                        aria-hidden
                        className={`absolute -right-2.5 -top-1.5 min-w-4 rounded-full px-1 text-center text-[9px] font-bold leading-4 tabular-nums ring-2 ring-white dark:ring-zinc-950 ${
                          badge.tone === 'critical'
                            ? 'bg-red-500 text-white'
                            : badge.tone === 'warning'
                              ? 'bg-amber-400 text-zinc-950'
                              : 'bg-cyan-500 text-white dark:bg-cyan-400 dark:text-zinc-950'
                        }`}
                      >
                        {badgeText}
                      </span>
                    )}
                  </span>
                  <span className="max-w-full truncate">{label}</span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={openDrawer}
              className="relative flex min-h-[48px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              <span className="relative">
                <Menu aria-hidden className="h-5 w-5" />
                {secondaryTone && (
                  <span
                    aria-hidden
                    className={`absolute -right-1 -top-0.5 h-2 w-2 rounded-full ring-2 ring-white dark:ring-zinc-950 ${DOT_CLASSES[secondaryTone]}`}
                  />
                )}
              </span>
              <span>Menu</span>
            </button>
          </div>
        </nav>

        <AdminCommandPalette
          open={commandOpen}
          snapshot={snapshot}
          onClose={() => setCommandOpen(false)}
        />
      </div>
    </AdminContext.Provider>
  );
}
