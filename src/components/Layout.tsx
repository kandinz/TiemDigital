import React, { useState } from 'react';
import {
  Wallet,
  Package,
  LifeBuoy,
  ShieldCheck,
  LogOut,
  LogIn,
  ShoppingCart,
  User,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import { useCart } from '../lib/cartContext.tsx';
import { formatVnd } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { BrandLogo } from './BrandLogo.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

/** Khung giao diện cửa hàng với thanh đỉnh kính mờ theo phong cách TD Flow, hỗ trợ sáng/tối. */
export function Layout({ children }: { children: React.ReactNode }) {
  const { user, walletBalanceVnd, signOut } = useAuth();
  const { totalCount } = useCart();
  const { path } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleSignOut = async () => {
    setMobileOpen(false);
    await signOut();
  };

  const navLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
      active
        ? 'bg-zinc-900 text-white shadow-sm dark:bg-white/14 dark:text-white'
        : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100'
    }`;

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl dark:border-zinc-800/80 dark:bg-zinc-950/85">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-4 lg:gap-6">
            <BrandLogo />
            <nav
              aria-label="Điều hướng chính"
              className="hidden items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-100/80 p-1 md:flex dark:border-white/10 dark:bg-white/[0.04]"
            >
              <Link to="/" className={navLinkClass(path === '/' || path.startsWith('/products/'))}>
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

          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />

            <Link
              to="/cart"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-700 transition-colors hover:border-cyan-500/50 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-cyan-400/50"
              title="Giỏ hàng"
            >
              <ShoppingCart className="h-4 w-4" />
              {totalCount > 0 && (
                <span className="font-mono-num absolute -right-1.5 -top-1.5 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-cyan-600 px-1 text-[10px] font-bold text-white ring-2 ring-white dark:bg-cyan-400 dark:text-zinc-950 dark:ring-zinc-950">
                  {totalCount}
                </span>
              )}
            </Link>

            {user ? (
              <>
                <Link
                  to="/wallet"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 text-xs font-semibold text-cyan-700 transition-colors hover:border-cyan-500/60 hover:bg-cyan-500/15 sm:text-sm dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:text-cyan-300 dark:hover:border-cyan-400/60"
                >
                  <Wallet className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono-num">{formatVnd(walletBalanceVnd)}</span>
                </Link>
                <Link
                  to="/account"
                  className="hidden h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:inline-flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700"
                  title="Tài khoản"
                >
                  <User className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  <span className="max-w-[110px] truncate">{user.username || user.name}</span>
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
                className="btn-primary hidden h-9 items-center gap-1.5 px-3.5 text-xs sm:inline-flex sm:text-sm"
              >
                <LogIn className="h-4 w-4" />
                Đăng nhập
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
          <div className="space-y-1 border-t border-zinc-200 bg-white px-4 py-3 md:hidden dark:border-zinc-800 dark:bg-zinc-950">
            <Link
              to="/"
              onClick={() => setMobileOpen(false)}
              className="block rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
            >
              Sản phẩm
            </Link>
            <Link
              to="/cart"
              onClick={() => setMobileOpen(false)}
              className="block rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
            >
              Giỏ hàng ({totalCount})
            </Link>
            {user ? (
              <>
                <Link
                  to="/orders"
                  onClick={() => setMobileOpen(false)}
                  className="block rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
                >
                  Đơn hàng
                </Link>
                <Link
                  to="/tickets"
                  onClick={() => setMobileOpen(false)}
                  className="block rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
                >
                  Ticket
                </Link>
                <Link
                  to="/account"
                  onClick={() => setMobileOpen(false)}
                  className="block rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
                >
                  Tài khoản ({user.username})
                </Link>
                {user.role === 'admin' && (
                  <Link
                    to="/admin"
                    onClick={() => setMobileOpen(false)}
                    className="block rounded-xl bg-cyan-500/10 px-3 py-2.5 text-sm font-semibold text-cyan-700 dark:bg-cyan-400/10 dark:text-cyan-300"
                  >
                    Bảng quản trị Admin
                  </Link>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full cursor-pointer rounded-xl px-3 py-2.5 text-left text-sm font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                >
                  Đăng xuất
                </button>
              </>
            ) : (
              <Link
                to="/auth"
                onClick={() => setMobileOpen(false)}
                className="block rounded-xl bg-cyan-600 px-3 py-2.5 text-center text-sm font-semibold text-white dark:bg-cyan-400 dark:text-zinc-950"
              >
                Đăng nhập
              </Link>
            )}
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>

      <footer className="border-t border-zinc-200/80 bg-white/70 dark:border-zinc-800/80 dark:bg-zinc-950/80">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 text-sm text-zinc-600 sm:grid-cols-[1.5fr_1fr] sm:items-center sm:px-6 dark:text-zinc-400">
          <div className="space-y-2.5">
            <BrandLogo subtitle="Tài khoản & bản quyền số" />
            <p className="max-w-md text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Hệ thống bán sản phẩm số, tài khoản AI và key bản quyền minh bạch giá vốn, sổ cái ví bất biến và bảo hành rõ từng món.
            </p>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium sm:justify-end">
            <Link to="/legal/terms" className="hover:text-cyan-600 dark:hover:text-cyan-400">
              Điều khoản &amp; Chủ quản
            </Link>
            <Link to="/legal/privacy" className="hover:text-cyan-600 dark:hover:text-cyan-400">
              Chính sách bảo mật
            </Link>
            <Link to="/legal/warranty" className="hover:text-cyan-600 dark:hover:text-cyan-400">
              Bảo hành &amp; Khiếu nại
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
