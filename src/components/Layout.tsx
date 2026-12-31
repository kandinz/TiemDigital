import React, { useState } from 'react';
import {
  Wallet,
  Package,
  LifeBuoy,
  ShieldCheck,
  LogOut,
  LogIn,
  User,
  Menu,
  X,
  Store,
} from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import { formatVnd } from '../lib/format.ts';
import { isAccountNavPath, isFocusedCheckoutPath, isStorefrontNavPath, Link, useRouter } from '../lib/router.tsx';
import { AppSwitcher } from './AppSwitcher.tsx';
import { BrandLogo } from './BrandLogo.tsx';
import { SupportFloatingWidget } from './SupportFloatingWidget.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

/** Khung giao diện cửa hàng với thanh đỉnh kính mờ, menu trượt và thanh điều hướng đáy cho di động. */
export function Layout({ children }: { children: React.ReactNode }) {
  const { user, walletBalanceVnd, signOut } = useAuth();
  const { path } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const hideMobileBottomNav = isFocusedCheckoutPath(path);

  const handleSignOut = async () => {
    setMobileOpen(false);
    await signOut();
  };

  const navLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors lg:px-3.5 ${
      active
        ? 'bg-zinc-900 text-white shadow-sm dark:bg-white/14 dark:text-white'
        : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100'
    }`;

  const bottomTabs = [
    {
      key: 'store',
      label: 'Cửa hàng',
      to: '/',
      active: isStorefrontNavPath(path),
      icon: Store,
    },
    {
      key: 'orders',
      label: 'Đơn hàng',
      to: '/orders',
      active: path.startsWith('/orders'),
      icon: Package,
    },
    {
      key: 'wallet',
      label: 'Ví',
      to: '/wallet',
      active: path.startsWith('/wallet') || path.startsWith('/pay/'),
      icon: Wallet,
    },
    {
      key: 'account',
      label: 'Tài khoản',
      to: user ? '/account' : '/auth',
      active: isAccountNavPath(path),
      icon: User,
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/85">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3.5 sm:h-16 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 lg:gap-5">
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <BrandLogo />
              <span
                aria-hidden
                className="hidden h-5 w-px shrink-0 bg-zinc-200 sm:block dark:bg-zinc-800"
              />
              <AppSwitcher
                onOpenChange={(isOpen) => {
                  if (isOpen) setMobileOpen(false);
                }}
              />
            </div>
            <nav
              aria-label="Điều hướng chính"
              className="hidden items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-100/80 p-1 md:flex dark:border-white/10 dark:bg-white/[0.04]"
            >
              <Link to="/" className={navLinkClass(isStorefrontNavPath(path))}>
                Sản phẩm
              </Link>
              {user && (
                <>
                  <Link to="/orders" className={navLinkClass(path.startsWith('/orders'))}>
                    <Package className="h-3.5 w-3.5" />
                    Đơn hàng
                  </Link>
                  <Link to="/tickets" className={navLinkClass(path.startsWith('/tickets'))}>
                    <LifeBuoy className="h-3.5 w-3.5" />
                    Ticket
                  </Link>
                </>
              )}
              {user?.role === 'admin' && (
                <Link to="/admin" className={navLinkClass(path.startsWith('/admin'))}>
                  <ShieldCheck className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                  Quản trị
                </Link>
              )}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ThemeToggle />

            {user ? (
              <>
                <Link
                  to="/wallet"
                  className="inline-flex h-9 max-w-[132px] items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 text-xs font-semibold text-cyan-700 transition-colors hover:border-cyan-500/60 hover:bg-cyan-500/15 sm:max-w-none sm:px-3 sm:text-sm dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:text-cyan-300 dark:hover:border-cyan-400/60"
                >
                  <Wallet className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-price truncate">{formatVnd(walletBalanceVnd)}</span>
                </Link>
                <Link
                  to="/account"
                  className="hidden h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:inline-flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700"
                  title="Tài khoản"
                >
                  <User className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  <span className="hidden max-w-[110px] truncate lg:inline">{user.username || user.name}</span>
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="hidden h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-transparent text-zinc-500 transition-colors hover:bg-red-500/10 hover:text-red-600 sm:inline-flex dark:text-zinc-400 dark:hover:text-red-400"
                  title="Đăng xuất"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            ) : (
              <Link
                to="/auth"
                className="btn-primary inline-flex h-9 items-center gap-1.5 px-3 text-xs sm:px-3.5 sm:text-sm"
              >
                <LogIn className="h-4 w-4" />
                <span className="whitespace-nowrap">Đăng nhập</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-700 md:hidden dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
              aria-label="Menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <>
            <button
              type="button"
              aria-label="Đóng menu"
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 top-[calc(3.5rem+env(safe-area-inset-top))] z-20 cursor-default bg-black/40 backdrop-blur-[1px] md:hidden"
            />
            <div className="relative z-30 space-y-1 border-t border-zinc-200 bg-white px-3.5 py-3 shadow-xl md:hidden dark:border-zinc-800 dark:bg-zinc-950">
              {user && (
                <>
                  <Link
                    to="/tickets"
                    onClick={() => setMobileOpen(false)}
                    className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
                  >
                    <LifeBuoy className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                    Ticket hỗ trợ
                  </Link>
                  {user.role === 'admin' && (
                    <Link
                      to="/admin"
                      onClick={() => setMobileOpen(false)}
                      className="flex min-h-[44px] items-center gap-2.5 rounded-xl bg-cyan-500/10 px-3 text-sm font-semibold text-cyan-700 dark:bg-cyan-400/10 dark:text-cyan-300"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      Bảng quản trị Admin
                    </Link>
                  )}
                </>
              )}

              <div className="border-t border-zinc-200/80 pt-2 dark:border-zinc-800/80">
                <Link
                  to="/legal/terms"
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                >
                  Điều khoản &amp; Chủ quản
                </Link>
                <Link
                  to="/legal/privacy"
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                >
                  Chính sách bảo mật
                </Link>
                <Link
                  to="/legal/warranty"
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
                >
                  Bảo hành &amp; Khiếu nại
                </Link>
              </div>

              {user ? (
                <div className="border-t border-zinc-200/80 pt-2 dark:border-zinc-800/80">
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="flex min-h-[44px] w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <LogOut className="h-4 w-4" />
                    Đăng xuất ({user.username || user.name})
                  </button>
                </div>
              ) : (
                <div className="border-t border-zinc-200/80 pt-2 dark:border-zinc-800/80">
                  <Link
                    to="/auth"
                    onClick={() => setMobileOpen(false)}
                    className="btn-primary flex min-h-[44px] items-center justify-center gap-2 text-sm"
                  >
                    <LogIn className="h-4 w-4" />
                    Đăng nhập / Đăng ký
                  </Link>
                </div>
              )}
            </div>
          </>
        )}
      </header>

      <main
        className={`mx-auto w-full max-w-7xl flex-1 px-3.5 pt-4 sm:px-6 ${
          hideMobileBottomNav ? 'pb-28 sm:py-7 sm:pb-28 lg:pb-8' : 'pb-24 sm:py-7 md:pb-7'
        }`}
      >
        {children}
      </main>

      <SupportFloatingWidget />

      {!hideMobileBottomNav && (
        <nav
          aria-label="Điều hướng di động"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/90 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden dark:border-zinc-800/90 dark:bg-zinc-950/95"
        >
          <div className="grid grid-cols-4">
            {bottomTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <Link
                  key={tab.key}
                  to={tab.to}
                  className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                    tab.active
                      ? 'text-cyan-600 dark:text-cyan-400'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {tab.active && (
                    <span
                      aria-hidden
                      className="absolute top-0 h-0.5 w-6 rounded-full bg-cyan-500 dark:bg-cyan-400"
                    />
                  )}
                  <Icon className="h-5 w-5" />
                  <span>{tab.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
