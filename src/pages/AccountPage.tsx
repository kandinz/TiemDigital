import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  LifeBuoy,
  Lock,
  LogIn,
  LogOut,
  Moon,
  Package,
  Pencil,
  Plus,
  Send,
  Shield,
  ShieldCheck,
  Sun,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { Modal } from '../components/Modal.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth, type AuthUser } from '../lib/authContext.tsx';
import { formatVnd } from '../lib/format.ts';
import { Link } from '../lib/router.tsx';
import { useTheme } from '../lib/themeContext.tsx';
import { showError, showToast } from '../lib/toast.ts';

export interface AccountActivitySummary {
  activeOrders: number;
  totalOrders: number;
  openTickets: number;
  totalTickets: number;
}

type ActiveSheet = 'profile' | 'telegram' | 'signout' | null;

const ACTIVE_ORDER_STATUSES = new Set(['pending_payment', 'preparing', 'partial']);
const OPEN_TICKET_STATUSES = new Set(['open', 'in_progress']);
const EMPTY_ACTIVITY: AccountActivitySummary = {
  activeOrders: 0,
  totalOrders: 0,
  openTickets: 0,
  totalTickets: 0,
};

/** Tạo chữ viết tắt tối đa 2 ký tự cho ảnh đại diện từ tên hiển thị hoặc tên đăng nhập. */
export function getUserInitials(name: string, username: string): string {
  const trimmedName = name.trim();
  if (trimmedName) {
    const parts = trimmedName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const first = Array.from(parts[0])[0] ?? '';
      const last = Array.from(parts[parts.length - 1])[0] ?? '';
      return `${first}${last}`.toLocaleUpperCase('vi-VN');
    }
    return Array.from(parts[0]).slice(0, 2).join('').toLocaleUpperCase('vi-VN');
  }
  const trimmedUsername = username.trim();
  if (trimmedUsername) {
    return Array.from(trimmedUsername).slice(0, 2).join('').toLocaleUpperCase('vi-VN');
  }
  return 'TD';
}

/** Tổng hợp nhanh số đơn đang xử lý và ticket đang mở từ danh sách trả về của API. */
export function summarizeAccountActivity(
  orders: ReadonlyArray<{ status: string }>,
  tickets: ReadonlyArray<{ status: string }>,
): AccountActivitySummary {
  let activeOrders = 0;
  for (const order of orders) {
    if (ACTIVE_ORDER_STATUSES.has(order.status)) activeOrders += 1;
  }
  let openTickets = 0;
  for (const ticket of tickets) {
    if (OPEN_TICKET_STATUSES.has(ticket.status)) openTickets += 1;
  }
  return {
    activeOrders,
    totalOrders: orders.length,
    openTickets,
    totalTickets: tickets.length,
  };
}

/** Sao chép văn bản vào clipboard với cơ chế dự phòng khi Clipboard API không khả dụng. */
async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Không thể sao chép tên đăng nhập.');
  }
}

/** Nhóm chọn giao diện sáng/tối dạng nút chuyển đoạn gọn gàng. */
function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <section className="space-y-2">
      <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        Giao diện &amp; Hiển thị
      </h2>
      <div className="card-surface flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300">
            {isDark ? <Moon className="h-4.5 w-4.5" /> : <Sun className="h-4.5 w-4.5" />}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">Giao diện</div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              {isDark ? 'Nền tối' : 'Nền sáng'}
            </div>
          </div>
        </div>

        <div
          role="group"
          aria-label="Chọn giao diện hiển thị"
          className="inline-grid grid-cols-2 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800/90"
        >
          <button
            type="button"
            aria-pressed={!isDark}
            onClick={() => setTheme('light')}
            className={`inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 ${
              !isDark
                ? 'bg-white text-zinc-950 shadow-sm dark:bg-zinc-950 dark:text-cyan-300'
                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            Sáng
          </button>
          <button
            type="button"
            aria-pressed={isDark}
            onClick={() => setTheme('dark')}
            className={`inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 ${
              isDark
                ? 'bg-white text-zinc-950 shadow-sm dark:bg-zinc-950 dark:text-cyan-300'
                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            Tối
          </button>
        </div>
      </div>
    </section>
  );
}

/** Nhóm liên kết điều khoản, bảo mật và chính sách bảo hành dạng danh sách bo góc. */
function PoliciesSection() {
  const items = [
    {
      to: '/legal/terms',
      label: 'Điều khoản & Chủ quản',
      icon: FileText,
      tintClass: 'bg-zinc-500/12 text-zinc-600 dark:bg-zinc-400/15 dark:text-zinc-300',
    },
    {
      to: '/legal/privacy',
      label: 'Chính sách bảo mật',
      icon: Shield,
      tintClass: 'bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300',
    },
    {
      to: '/legal/warranty',
      label: 'Bảo hành & Khiếu nại',
      icon: BadgeCheck,
      tintClass: 'bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300',
    },
  ];

  return (
    <section className="space-y-2">
      <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        Thông tin &amp; Chính sách
      </h2>
      <div className="card-surface divide-y divide-zinc-200/70 overflow-hidden dark:divide-zinc-800/80">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="flex min-h-[52px] items-center gap-3 px-3.5 py-3 transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
            >
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${item.tintClass}`}>
                <Icon className="h-4.5 w-4.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
                {item.label}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** Khung xương tải trang tài khoản để tránh chớp màn hình đăng nhập khi tải lại. */
function AccountSkeleton() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 sm:space-y-5" aria-busy="true" aria-label="Đang tải tài khoản">
      <div className="card-surface h-36 animate-pulse bg-zinc-200/50 dark:bg-zinc-900/70" />
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
        <div className="card-surface h-20 animate-pulse bg-zinc-200/50 dark:bg-zinc-900/70" />
        <div className="card-surface h-20 animate-pulse bg-zinc-200/50 dark:bg-zinc-900/70" />
      </div>
      <div className="card-surface h-44 animate-pulse bg-zinc-200/50 dark:bg-zinc-900/70" />
    </div>
  );
}

/** Giao diện tab tài khoản khi khách chưa đăng nhập, vẫn cho đổi giao diện và xem chính sách. */
function GuestAccountView() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8 sm:space-y-5 md:pb-0">
      <section className="hero-glow card-surface space-y-4 p-5 text-center sm:p-6">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/12 text-cyan-700 ring-1 ring-inset ring-cyan-500/20 dark:bg-cyan-400/15 dark:text-cyan-300 dark:ring-cyan-400/25">
          <User className="h-7 w-7" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            Tài khoản Tiệm Digital
          </h1>
          <p className="mx-auto max-w-sm text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
            Đăng nhập để xem số dư ví, theo dõi đơn hàng và gửi hỗ trợ bảo hành.
          </p>
        </div>
        <Link
          to="/auth"
          className="btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm sm:w-auto sm:min-w-[220px]"
        >
          <LogIn className="h-4 w-4" />
          Đăng nhập / Đăng ký
        </Link>
      </section>

      <AppearanceSection />
      <PoliciesSection />
    </div>
  );
}

/** Trang tài khoản cá nhân kết nối Hub đổi mật khẩu và tùy chọn giao diện sáng/tối. */
export function AccountPage() {
  const { user, loading, walletBalanceVnd, refreshMe, signOut } = useAuth();

  if (loading) {
    return <AccountSkeleton />;
  }

  if (!user) {
    return <GuestAccountView />;
  }

  return (
    <AccountHub
      user={user}
      walletBalanceVnd={walletBalanceVnd}
      refreshMe={refreshMe}
      signOut={signOut}
    />
  );
}

/** Trung tâm tài khoản theo bố cục app di động với hồ sơ, ví, thao tác nhanh và bottom-sheet chỉnh sửa. */
export function AccountHub({
  user,
  walletBalanceVnd,
  refreshMe,
  signOut,
}: {
  user: AuthUser;
  walletBalanceVnd: number;
  refreshMe: () => Promise<void>;
  signOut: () => Promise<void>;
}) {
  const [activity, setActivity] = useState<AccountActivitySummary>(EMPTY_ACTIVITY);
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [nameInput, setNameInput] = useState(user.name);
  const [telegramInput, setTelegramInput] = useState(user.telegramChatId ?? '');
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [copiedUsername, setCopiedUsername] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void refreshMe();
  }, [user.id, refreshMe]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      apiRequest<{ orders?: Array<{ status: string }> }>('/api/orders').catch(() => null),
      apiRequest<{ tickets?: Array<{ status: string }> }>('/api/tickets').catch(() => null),
    ]).then(([ordersRes, ticketsRes]) => {
      if (!active) return;
      const orders = Array.isArray(ordersRes?.orders) ? ordersRes.orders : [];
      const tickets = Array.isArray(ticketsRes?.tickets) ? ticketsRes.tickets : [];
      setActivity(summarizeAccountActivity(orders, tickets));
    });
    return () => {
      active = false;
    };
  }, [user.id]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const openProfileSheet = () => {
    setNameInput(user.name);
    setSheetError(null);
    setActiveSheet('profile');
  };

  const openTelegramSheet = () => {
    setTelegramInput(user.telegramChatId ?? '');
    setSheetError(null);
    setActiveSheet('telegram');
  };

  const closeSheet = () => {
    if (saving || signingOut) return;
    setSheetError(null);
    setActiveSheet(null);
  };

  const handleCopyUsername = async () => {
    try {
      await copyTextToClipboard(user.username);
      setCopiedUsername(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedUsername(false);
        copyTimerRef.current = null;
      }, 1500);
      showToast('Đã sao chép tên đăng nhập.');
    } catch (err) {
      showError(err, 'Không thể sao chép tên đăng nhập.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSheetError(null);
    const trimmedName = nameInput.trim();
    if (trimmedName.length < 2) {
      setSheetError('Tên hiển thị phải có ít nhất 2 ký tự.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: trimmedName,
          telegramChatId: user.telegramChatId ?? null,
        }),
      });
      await refreshMe();
      setActiveSheet(null);
      showToast('Đã cập nhật thông tin cá nhân.');
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : 'Cập nhật thất bại.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTelegram = async (e: React.FormEvent) => {
    e.preventDefault();
    setSheetError(null);
    const trimmedTelegram = telegramInput.trim();
    if (trimmedTelegram.length > 64) {
      setSheetError('Telegram Chat ID tối đa 64 ký tự.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: user.name,
          telegramChatId: trimmedTelegram || null,
        }),
      });
      await refreshMe();
      setActiveSheet(null);
      showToast(
        trimmedTelegram ? 'Đã cập nhật thông báo Telegram.' : 'Đã tắt thông báo Telegram.',
      );
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : 'Cập nhật thất bại.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } catch (err) {
      showError(err, 'Không thể đăng xuất lúc này.');
      setSigningOut(false);
    }
  };

  const ordersSubtitle =
    activity.activeOrders > 0
      ? `${activity.activeOrders} đang xử lý`
      : activity.totalOrders > 0
        ? `${activity.totalOrders} đơn đã đặt`
        : 'Theo dõi & bảo hành';
  const ticketsSubtitle =
    activity.openTickets > 0
      ? `${activity.openTickets} đang mở`
      : activity.totalTickets > 0
        ? `${activity.totalTickets} yêu cầu`
        : 'Bảo hành & hỗ trợ';

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-8 sm:space-y-5 md:pb-0">
      <h1 className="sr-only sm:not-sr-only sm:text-2xl sm:font-bold sm:tracking-tight sm:text-zinc-950 dark:sm:text-zinc-50">
        Tài khoản
      </h1>

      <section className="hero-glow card-surface overflow-hidden p-4 sm:p-5">
        <div className="flex items-center gap-3.5">
          <div
            aria-hidden
            className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/20 via-sky-500/15 to-violet-500/20 text-lg font-bold tracking-tight text-cyan-800 ring-1 ring-inset ring-cyan-500/25 sm:h-14 sm:w-14 sm:text-xl dark:from-cyan-400/20 dark:via-sky-400/15 dark:to-violet-400/20 dark:text-cyan-200 dark:ring-cyan-400/30"
          >
            {getUserInitials(user.name, user.username)}
          </div>

          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="truncate text-base font-bold text-zinc-950 sm:text-lg dark:text-zinc-50">
                {user.name}
              </span>
              {user.role === 'admin' && (
                <span className="shrink-0 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-700 dark:border-cyan-400/30 dark:bg-cyan-400/15 dark:text-cyan-300">
                  Admin
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyUsername()}
              aria-label="Sao chép tên đăng nhập"
              className="font-code inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg py-0.5 text-xs font-medium text-zinc-500 transition-colors hover:text-cyan-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:text-zinc-400 dark:hover:text-cyan-300"
            >
              <span className="truncate">@{user.username}</span>
              {copiedUsername ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3 shrink-0" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={openProfileSheet}
            className="btn-secondary inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
          >
            <Pencil className="h-3.5 w-3.5" />
            Sửa
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-zinc-200/75 pt-3.5 dark:border-zinc-800/80">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              <Wallet className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              Số dư ví
            </div>
            <div className="font-price truncate text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
              {formatVnd(walletBalanceVnd)}
            </div>
          </div>
          <Link
            to="/wallet"
            className="btn-primary inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            Nạp tiền
          </Link>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2.5 sm:gap-3" aria-label="Thao tác nhanh">
        <Link
          to="/orders"
          className="card-surface flex min-h-[76px] items-center gap-3 p-3.5 transition-colors hover:border-cyan-500/40 active:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:p-4 dark:hover:border-cyan-400/35 dark:active:bg-white/[0.04]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300">
            <Package className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              Đơn hàng
            </span>
            <span
              className={`block truncate text-xs ${
                activity.activeOrders > 0
                  ? 'font-medium text-amber-700 dark:text-amber-300'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {ordersSubtitle}
            </span>
          </span>
        </Link>

        <Link
          to="/tickets"
          className="card-surface flex min-h-[76px] items-center gap-3 p-3.5 transition-colors hover:border-cyan-500/40 active:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:p-4 dark:hover:border-cyan-400/35 dark:active:bg-white/[0.04]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300">
            <LifeBuoy className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              Ticket hỗ trợ
            </span>
            <span
              className={`block truncate text-xs ${
                activity.openTickets > 0
                  ? 'font-medium text-cyan-700 dark:text-cyan-300'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {ticketsSubtitle}
            </span>
          </span>
        </Link>
      </section>

      {user.role === 'admin' && (
        <Link
          to="/admin"
          className="flex min-h-[58px] items-center gap-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-3 transition-colors hover:bg-cyan-500/15 active:bg-cyan-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:hover:bg-cyan-400/15"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-600 text-white dark:bg-cyan-400 dark:text-zinc-950">
            <ShieldCheck className="h-4.5 w-4.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-cyan-900 dark:text-cyan-100">
              Bảng quản trị Admin
            </span>
            <span className="block truncate text-xs text-cyan-800/80 dark:text-cyan-200/80">
              Quản lý đơn hàng, kho &amp; nhà cung cấp
            </span>
          </span>
          <ChevronRight className="h-4.5 w-4.5 shrink-0 text-cyan-700 dark:text-cyan-300" />
        </Link>
      )}

      <section className="space-y-2">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Tài khoản &amp; Bảo mật
        </h2>
        <div className="card-surface divide-y divide-zinc-200/70 overflow-hidden dark:divide-zinc-800/80">
          <button
            type="button"
            onClick={openProfileSheet}
            className="flex min-h-[56px] w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300">
              <User className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
                Thông tin cá nhân
              </span>
              <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                {user.name}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
          </button>

          <button
            type="button"
            onClick={openTelegramSheet}
            className="flex min-h-[56px] w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:bg-sky-400/15 dark:text-sky-300">
              <Send className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
                Thông báo Telegram
              </span>
              <span
                className={`block truncate text-xs text-zinc-500 dark:text-zinc-400 ${
                  user.telegramChatId ? 'font-code' : ''
                }`}
              >
                {user.telegramChatId
                  ? `Chat ID: ${user.telegramChatId}`
                  : 'Nhận tin nhắn khi giao đơn & bảo hành'}
              </span>
            </span>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                user.telegramChatId
                  ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
                  : 'bg-zinc-500/12 text-zinc-600 dark:bg-zinc-400/15 dark:text-zinc-400'
              }`}
            >
              {user.telegramChatId ? 'Đã bật' : 'Chưa bật'}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
          </button>

          <a
            href="/api/hub/account"
            className="flex min-h-[56px] w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/12 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300">
              <Lock className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
                Mật khẩu &amp; bảo mật
              </span>
              <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                Đổi mật khẩu tại Tiệm Digital Hub
              </span>
            </span>
            <ExternalLink className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
          </a>
        </div>
      </section>

      <AppearanceSection />
      <PoliciesSection />

      <div className="space-y-3 pt-1">
        <button
          type="button"
          onClick={() => setActiveSheet('signout')}
          className="flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-4 text-sm font-semibold text-red-700 transition-colors hover:bg-red-500/15 active:bg-red-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 dark:border-red-400/25 dark:bg-red-500/12 dark:text-red-300 dark:hover:bg-red-500/20"
        >
          <LogOut className="h-4 w-4" />
          Đăng xuất
        </button>
        <p className="text-center text-[11px] text-zinc-400 dark:text-zinc-500">
          Tiệm Digital · Đồng bộ tài khoản với TD Flow Hub
        </p>
      </div>

      {activeSheet === 'profile' && (
        <Modal
          title="Thông tin cá nhân"
          onClose={closeSheet}
          onSubmit={handleSaveProfile}
          footer={
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={closeSheet}
                className="btn-secondary min-h-[44px] cursor-pointer px-4 text-sm"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-primary min-h-[44px] cursor-pointer px-5 text-sm"
              >
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
              Tên đăng nhập:{' '}
              <strong className="font-code font-semibold text-zinc-950 dark:text-zinc-100">
                @{user.username}
              </strong>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="account-display-name"
                className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
              >
                Tên hiển thị
              </label>
              <input
                id="account-display-name"
                type="text"
                required
                minLength={2}
                maxLength={100}
                autoComplete="name"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                className="input-field h-11"
              />
            </div>

            {sheetError && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                {sheetError}
              </p>
            )}
          </div>
        </Modal>
      )}

      {activeSheet === 'telegram' && (
        <Modal
          title="Thông báo Telegram"
          onClose={closeSheet}
          onSubmit={handleSaveTelegram}
          footer={
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={closeSheet}
                className="btn-secondary min-h-[44px] cursor-pointer px-4 text-sm"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-primary min-h-[44px] cursor-pointer px-5 text-sm"
              >
                {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Nhập Telegram Chat ID cá nhân để nhận thông báo tự động về đơn hàng và bảo hành. Để
              trống rồi lưu nếu muốn tắt.
            </p>

            <div className="space-y-1.5">
              <label
                htmlFor="account-telegram-chat-id"
                className="text-sm font-medium text-zinc-900 dark:text-zinc-100"
              >
                Telegram Chat ID
              </label>
              <div className="relative">
                <input
                  id="account-telegram-chat-id"
                  type="text"
                  maxLength={64}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="VD: 123456789"
                  value={telegramInput}
                  onChange={(e) => setTelegramInput(e.target.value)}
                  className="input-field font-code h-11 pr-10"
                />
                {telegramInput && (
                  <button
                    type="button"
                    aria-label="Xóa Telegram Chat ID"
                    onClick={() => setTelegramInput('')}
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {sheetError && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                {sheetError}
              </p>
            )}
          </div>
        </Modal>
      )}

      {activeSheet === 'signout' && (
        <Modal
          title="Đăng xuất tài khoản?"
          onClose={closeSheet}
          footer={
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end">
              <button
                type="button"
                disabled={signingOut}
                onClick={closeSheet}
                className="btn-secondary min-h-[44px] cursor-pointer px-4 text-sm"
              >
                Ở lại
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void handleConfirmSignOut()}
                className="btn-danger min-h-[44px] cursor-pointer px-5 text-sm"
              >
                {signingOut ? 'Đang đăng xuất...' : 'Đăng xuất'}
              </button>
            </div>
          }
        >
          <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
            Bạn sẽ đăng xuất khỏi Tiệm Digital và Tiệm Digital Hub trên thiết bị này.
          </p>
        </Modal>
      )}
    </div>
  );
}
