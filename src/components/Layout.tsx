import React, { useState } from 'react';
import {
  ShieldCheck,
  Wallet,
  Package,
  LifeBuoy,
  LayoutDashboard,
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

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, walletBalanceVnd, signOut } = useAuth();
  const { totalCount } = useCart();
  const { path, navigate } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleSignOut = async () => {
    await signOut();
    setMobileOpen(false);
    navigate('/');
  };

  const navLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
      active
        ? 'bg-[#EAF5F1] text-[#0B6E4F]'
        : 'text-[#526075] hover:bg-[#EFF2F6] hover:text-[#0F172A]'
    }`;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[#E4E8EF] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2.5 text-[#0F172A]">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B6E4F] text-white">
                <ShieldCheck className="h-4.5 w-4.5" />
              </span>
              <span className="text-base font-bold tracking-tight">Tiệm Digital</span>
            </Link>

            <nav className="hidden md:flex items-center gap-1">
              <Link to="/" className={navLinkClass(path === '/' || path.startsWith('/products/'))}>
                Sản phẩm
              </Link>
              {user && (
                <>
                  <Link to="/orders" className={navLinkClass(path.startsWith('/orders'))}>
                    <Package className="h-4 w-4" />
                    Đơn hàng
                  </Link>
                  <Link to="/tickets" className={navLinkClass(path.startsWith('/tickets'))}>
                    <LifeBuoy className="h-4 w-4" />
                    Ticket
                  </Link>
                </>
              )}
              {user?.role === 'admin' && (
                <Link to="/admin" className={navLinkClass(path.startsWith('/admin'))}>
                  <LayoutDashboard className="h-4 w-4" />
                  Quản trị
                </Link>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/cart"
              className="relative inline-flex items-center justify-center rounded-lg border border-[#E4E8EF] bg-white p-2 text-[#0F172A] hover:border-[#0B6E4F]"
              title="Giỏ hàng"
            >
              <ShoppingCart className="h-4 w-4" />
              {totalCount > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[#0B6E4F] px-1 font-mono-num text-[10px] font-bold text-white">
                  {totalCount}
                </span>
              )}
            </Link>

            {user ? (
              <>
                <Link
                  to="/wallet"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5DCE6] bg-[#F7F8FA] px-2.5 py-1.5 text-sm font-semibold text-[#0F172A] hover:border-[#0B6E4F] transition-colors"
                >
                  <Wallet className="h-4 w-4 text-[#0B6E4F]" />
                  <span className="font-mono-num">{formatVnd(walletBalanceVnd)}</span>
                </Link>
                <Link
                  to="/account"
                  className="hidden sm:inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-[#526075] hover:bg-[#EFF2F6] hover:text-[#0F172A]"
                  title="Tài khoản"
                >
                  <User className="h-4 w-4" />
                  <span>{user.username || user.name}</span>
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="hidden sm:inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-[#526075] hover:bg-[#FDEEEE] hover:text-[#9B1C1C] transition-colors cursor-pointer"
                  title="Đăng xuất"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            ) : (
              <Link
                to="/auth"
                className="btn-primary hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-sm"
              >
                <LogIn className="h-4 w-4" />
                Đăng nhập
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="md:hidden inline-flex items-center justify-center rounded-lg border border-[#E4E8EF] p-2 text-[#0F172A] cursor-pointer"
              aria-label="Menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="md:hidden border-t border-[#E4E8EF] bg-white px-4 py-3 space-y-1">
            <Link to="/" onClick={() => setMobileOpen(false)} className="block rounded-lg px-3 py-2 text-sm hover:bg-[#EFF2F6]">Sản phẩm</Link>
            <Link to="/cart" onClick={() => setMobileOpen(false)} className="block rounded-lg px-3 py-2 text-sm hover:bg-[#EFF2F6]">Giỏ hàng ({totalCount})</Link>
            {user ? (
              <>
                <Link to="/orders" onClick={() => setMobileOpen(false)} className="block rounded-lg px-3 py-2 text-sm hover:bg-[#EFF2F6]">Đơn hàng</Link>
                <Link to="/tickets" onClick={() => setMobileOpen(false)} className="block rounded-lg px-3 py-2 text-sm hover:bg-[#EFF2F6]">Ticket</Link>
                <Link to="/account" onClick={() => setMobileOpen(false)} className="block rounded-lg px-3 py-2 text-sm hover:bg-[#EFF2F6]">Tài khoản</Link>
                {user.role === 'admin' && (
                  <Link to="/admin" onClick={() => setMobileOpen(false)} className="block rounded-lg px-3 py-2 text-sm font-semibold text-[#0B6E4F] hover:bg-[#EAF5F1]">Quản trị</Link>
                )}
                <button type="button" onClick={handleSignOut} className="w-full rounded-lg px-3 py-2 text-left text-sm text-[#9B1C1C] hover:bg-[#FDEEEE] cursor-pointer">
                  Đăng xuất
                </button>
              </>
            ) : (
              <Link to="/auth" onClick={() => setMobileOpen(false)} className="block rounded-lg px-3 py-2 text-sm font-semibold text-[#0B6E4F]">Đăng nhập</Link>
            )}
          </div>
        )}
      </header>

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>

      <footer className="border-t border-[#E4E8EF] bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-sm text-[#526075] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <span className="font-semibold text-[#0F172A]">Tiệm Digital</span> · Cửa hàng sản phẩm số &amp; bản quyền phần mềm
          </div>
          <div className="flex flex-wrap gap-4">
            <Link to="/legal/terms" className="hover:text-[#0B6E4F]">Điều khoản &amp; Chủ quản</Link>
            <Link to="/legal/privacy" className="hover:text-[#0B6E4F]">Bảo mật</Link>
            <Link to="/legal/warranty" className="hover:text-[#0B6E4F]">Bảo hành &amp; Khiếu nại</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
