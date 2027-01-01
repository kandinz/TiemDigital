import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  BellRing,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  LifeBuoy,
  Link2,
  Lock,
  LogIn,
  LogOut,
  MessageCircle,
  MessagesSquare,
  Package,
  Pencil,
  Plus,
  Send,
  Shield,
  ShieldCheck,
  Unplug,
  User,
  Wallet,
} from 'lucide-react';
import { Modal } from '../components/Modal.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth, type AuthUser } from '../lib/authContext.tsx';
import { formatVnd } from '../lib/format.ts';
import { rememberReturnPath } from '../lib/returnPath.ts';
import { Link } from '../lib/router.tsx';
import {
  buildExternalSupportChannels,
  useSupportConfig,
  type ExternalSupportChannel,
  type SupportConfig,
} from '../lib/support.ts';
import { showError, showToast } from '../lib/toast.ts';

export interface AccountActivitySummary {
  activeOrders: number;
  totalOrders: number;
  openTickets: number;
  totalTickets: number;
}

type ActiveSheet = 'profile' | 'signout' | 'tg_link' | 'tg_unlink' | 'tg_confirm' | null;

interface TelegramAccountStatus {
  botConfigured: boolean;
  botUsername: string;
  shopEnabled: boolean;
  linked: boolean;
  telegramUsername: string;
  telegramName: string;
  chatId: string | null;
  notifyProducts: boolean;
  linkedAt: number | null;
}

interface TelegramLinkTokenInfo {
  deepLinkUrl: string | null;
  shortCode: string;
  botUsername: string;
  expiresAt: number;
}

interface TelegramLinkPreviewInfo {
  chatId: string;
  telegramUsername: string;
  telegramName: string;
  expiresAt: number;
}

function readTelegramLinkQueryToken(): string | null {
  if (typeof window === 'undefined') return null;
  const token = new URLSearchParams(window.location.search).get('tg_link')?.trim() ?? '';
  return token || null;
}

function clearTelegramLinkQueryToken(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('tg_link')) return;
  url.searchParams.delete('tg_link');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

const SUPPORT_CHANNEL_ICONS: Record<ExternalSupportChannel['key'], typeof MessageCircle> = {
  zalo: MessageCircle,
  telegram: Send,
  messenger: MessagesSquare,
};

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
        Chính sách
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

/** Nhóm kênh hỗ trợ trực tuyến chỉ hiển thị trên mobile (desktop dùng nút nổi góc dưới phải). */
function SupportSection({
  isLoggedIn,
  supportConfig,
}: {
  isLoggedIn: boolean;
  supportConfig?: SupportConfig;
}) {
  const support = useSupportConfig(supportConfig);
  const externalChannels = buildExternalSupportChannels(support);

  return (
    <section className="space-y-2 md:hidden" aria-label="Hỗ trợ">
      <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        Hỗ trợ
      </h2>
      <div className="card-surface divide-y divide-zinc-200/70 overflow-hidden dark:divide-zinc-800/80">
        {externalChannels.map((channel) => {
          const Icon = SUPPORT_CHANNEL_ICONS[channel.key];
          return (
            <a
              key={channel.key}
              href={channel.href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${channel.tintClass}`}
              >
                <Icon className="h-4.5 w-4.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
                {channel.label}
              </span>
              <ExternalLink className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
            </a>
          );
        })}

        <Link
          to={isLoggedIn ? '/tickets' : '/auth'}
          className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300">
            <LifeBuoy className="h-4.5 w-4.5" />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
            {isLoggedIn ? 'Gửi Ticket hỗ trợ' : 'Đăng nhập gửi Ticket'}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
        </Link>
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

/** Giao diện tab tài khoản khi khách chưa đăng nhập, vẫn cho liên hệ hỗ trợ và xem chính sách. */
export function GuestAccountView({
  supportConfig,
  pendingTelegramLinkToken,
}: {
  supportConfig?: SupportConfig;
  pendingTelegramLinkToken?: string | null;
}) {
  const queryToken = pendingTelegramLinkToken ?? readTelegramLinkQueryToken();

  useEffect(() => {
    if (queryToken) {
      rememberReturnPath(`/account?tg_link=${encodeURIComponent(queryToken)}`);
    }
  }, [queryToken]);

  return (
    <div className="mx-auto max-w-2xl space-y-4 sm:space-y-5">
      <section className="hero-glow card-surface space-y-4 p-5 text-center sm:p-6">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/12 text-cyan-700 ring-1 ring-inset ring-cyan-500/20 dark:bg-cyan-400/15 dark:text-cyan-300 dark:ring-cyan-400/25">
          <User className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
          Tài khoản Tiệm Digital
        </h1>
        {queryToken && (
          <p className="mx-auto max-w-md rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3.5 py-2.5 text-xs font-medium text-cyan-800 dark:border-cyan-400/25 dark:bg-cyan-400/10 dark:text-cyan-200">
            Đăng nhập hoặc tạo tài khoản xong hệ thống sẽ đưa bạn quay lại để hoàn tất kết nối Telegram.
          </p>
        )}
        <Link
          to="/auth"
          className="btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm sm:w-auto sm:min-w-[220px]"
        >
          <LogIn className="h-4 w-4" />
          Đăng nhập / Đăng ký
        </Link>
      </section>

      <SupportSection isLoggedIn={false} supportConfig={supportConfig} />
      <PoliciesSection />
    </div>
  );
}

/** Trang tài khoản cá nhân kết nối Hub đổi mật khẩu, kênh hỗ trợ mobile và chính sách. */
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
  supportConfig,
}: {
  user: AuthUser;
  walletBalanceVnd: number;
  refreshMe: () => Promise<void>;
  signOut: () => Promise<void>;
  supportConfig?: SupportConfig;
}) {
  const [activity, setActivity] = useState<AccountActivitySummary>(EMPTY_ACTIVITY);
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [nameInput, setNameInput] = useState(user.name);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [copiedUsername, setCopiedUsername] = useState(false);
  const [tgStatus, setTgStatus] = useState<TelegramAccountStatus | null>(null);
  const [tgTokenInfo, setTgTokenInfo] = useState<TelegramLinkTokenInfo | null>(null);
  const [tgPreview, setTgPreview] = useState<TelegramLinkPreviewInfo | null>(null);
  const [tgQueryToken, setTgQueryToken] = useState<string | null>(() => readTelegramLinkQueryToken());
  const [tgBusy, setTgBusy] = useState(false);
  const [copiedLinkCode, setCopiedLinkCode] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const loadTelegramStatus = useCallback(async () => {
    try {
      const res = await apiRequest<TelegramAccountStatus>('/api/account/telegram');
      setTgStatus(res);
      return res;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshMe();
    void loadTelegramStatus();
  }, [user.id, refreshMe, loadTelegramStatus]);

  useEffect(() => {
    if (!tgQueryToken) return;
    let active = true;
    void apiRequest<{ ok: true; preview: TelegramLinkPreviewInfo }>(
      `/api/account/telegram/link-preview?token=${encodeURIComponent(tgQueryToken)}`,
    )
      .then((res) => {
        if (!active) return;
        setTgPreview(res.preview);
        setSheetError(null);
        setActiveSheet('tg_confirm');
      })
      .catch((err) => {
        if (!active) return;
        showError(err, 'Liên kết Telegram đã hết hạn hoặc không hợp lệ.');
        clearTelegramLinkQueryToken();
        setTgQueryToken(null);
      });
    return () => {
      active = false;
    };
  }, [tgQueryToken]);

  useEffect(() => {
    if (activeSheet !== 'tg_link') return;
    const timer = window.setInterval(() => {
      void loadTelegramStatus().then((status) => {
        if (status?.linked) {
          setActiveSheet(null);
          setTgTokenInfo(null);
          void refreshMe();
          showToast('Đã kết nối tài khoản Telegram thành công!');
        }
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeSheet, loadTelegramStatus, refreshMe]);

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

  const handleOpenTelegramLinkModal = async () => {
    setSheetError(null);
    setTgBusy(true);
    try {
      const res = await apiRequest<TelegramLinkTokenInfo & { ok: true }>(
        '/api/account/telegram/link-token',
        { method: 'POST' },
      );
      setTgTokenInfo(res);
      setActiveSheet('tg_link');
    } catch (err) {
      showError(err, 'Bot Telegram chưa sẵn sàng để kết nối.');
    } finally {
      setTgBusy(false);
    }
  };

  const handleCopyLinkCode = async () => {
    if (!tgTokenInfo?.shortCode) return;
    try {
      await copyTextToClipboard(`/link ${tgTokenInfo.shortCode}`);
      setCopiedLinkCode(true);
      window.setTimeout(() => setCopiedLinkCode(false), 1500);
      showToast('Đã sao chép lệnh liên kết.');
    } catch (err) {
      showError(err, 'Không thể sao chép lệnh liên kết.');
    }
  };

  const handleConfirmTelegramFromWeb = async () => {
    if (!tgQueryToken || tgBusy) return;
    setTgBusy(true);
    setSheetError(null);
    try {
      await apiRequest('/api/account/telegram/link-complete', {
        method: 'POST',
        body: JSON.stringify({ token: tgQueryToken }),
      });
      clearTelegramLinkQueryToken();
      setTgQueryToken(null);
      setTgPreview(null);
      setActiveSheet(null);
      await Promise.all([loadTelegramStatus(), refreshMe()]);
      showToast('Đã kết nối tài khoản Telegram thành công!');
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : 'Không thể xác nhận liên kết Telegram.');
    } finally {
      setTgBusy(false);
    }
  };

  const handleToggleTelegramNotify = async () => {
    if (!tgStatus || !tgStatus.linked || tgBusy) return;
    const nextValue = !tgStatus.notifyProducts;
    setTgBusy(true);
    try {
      await apiRequest('/api/account/telegram/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ notifyProducts: nextValue }),
      });
      setTgStatus({ ...tgStatus, notifyProducts: nextValue });
      showToast(
        nextValue
          ? 'Đã bật thông báo sản phẩm mới & tồn kho.'
          : 'Đã tắt thông báo sản phẩm mới & tồn kho.',
      );
    } catch (err) {
      showError(err, 'Không thể cập nhật tùy chọn thông báo.');
    } finally {
      setTgBusy(false);
    }
  };

  const handleConfirmTelegramUnlink = async () => {
    if (tgBusy) return;
    setTgBusy(true);
    try {
      await apiRequest('/api/account/telegram/link', { method: 'DELETE' });
      setActiveSheet(null);
      await Promise.all([loadTelegramStatus(), refreshMe()]);
      showToast('Đã ngắt kết nối tài khoản Telegram.');
    } catch (err) {
      showError(err, 'Không thể ngắt kết nối Telegram.');
    } finally {
      setTgBusy(false);
    }
  };

  const ordersSubtitle =
    activity.activeOrders > 0
      ? `${activity.activeOrders} đang xử lý`
      : activity.totalOrders > 0
        ? `${activity.totalOrders} đơn`
        : null;
  const ticketsSubtitle =
    activity.openTickets > 0
      ? `${activity.openTickets} đang mở`
      : activity.totalTickets > 0
        ? `${activity.totalTickets} ticket`
        : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4 sm:space-y-5">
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
          className="card-surface flex min-h-[68px] items-center gap-3 p-3.5 transition-colors hover:border-cyan-500/40 active:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:p-4 dark:hover:border-cyan-400/35 dark:active:bg-white/[0.04]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300">
            <Package className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              Đơn hàng
            </span>
            {ordersSubtitle && (
              <span
                className={`block truncate text-xs ${
                  activity.activeOrders > 0
                    ? 'font-medium text-amber-700 dark:text-amber-300'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {ordersSubtitle}
              </span>
            )}
          </span>
        </Link>

        <Link
          to="/tickets"
          className="card-surface flex min-h-[68px] items-center gap-3 p-3.5 transition-colors hover:border-cyan-500/40 active:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:p-4 dark:hover:border-cyan-400/35 dark:active:bg-white/[0.04]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300">
            <LifeBuoy className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              Ticket hỗ trợ
            </span>
            {ticketsSubtitle && (
              <span
                className={`block truncate text-xs ${
                  activity.openTickets > 0
                    ? 'font-medium text-cyan-700 dark:text-cyan-300'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {ticketsSubtitle}
              </span>
            )}
          </span>
        </Link>
      </section>

      {user.role === 'admin' && (
        <Link
          to="/admin"
          className="flex min-h-[52px] items-center gap-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-3 transition-colors hover:bg-cyan-500/15 active:bg-cyan-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:hover:bg-cyan-400/15"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-600 text-white dark:bg-cyan-400 dark:text-zinc-950">
            <ShieldCheck className="h-4.5 w-4.5" />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-cyan-900 dark:text-cyan-100">
            Bảng quản trị Admin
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
            className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300">
              <User className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
              Thông tin cá nhân
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
          </button>

          <a
            href="/api/hub/account"
            className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-500 sm:px-4 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/12 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300">
              <Lock className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-950 dark:text-zinc-100">
              Mật khẩu &amp; bảo mật
            </span>
            <ExternalLink className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
          </a>
        </div>
      </section>

      <section className="space-y-2" aria-label="Kết nối Telegram">
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Kết nối Telegram
        </h2>
        <div className="card-surface divide-y divide-zinc-200/70 overflow-hidden dark:divide-zinc-800/80">
          <div className="flex min-h-[60px] flex-wrap items-center gap-3 px-3.5 py-3 sm:px-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:bg-sky-400/15 dark:text-sky-300">
              <Send className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-zinc-950 dark:text-zinc-100">
                  Mua hàng &amp; thông báo qua Bot
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    tgStatus?.linked
                      ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
                      : 'bg-zinc-500/10 text-zinc-600 dark:bg-zinc-700/60 dark:text-zinc-300'
                  }`}
                >
                  {tgStatus?.linked ? 'Đã kết nối' : 'Chưa kết nối'}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                {tgStatus?.linked
                  ? tgStatus.telegramUsername
                    ? `@${tgStatus.telegramUsername} · Đồng bộ ví & đơn hàng`
                    : `${tgStatus.telegramName || 'Telegram'} · Đồng bộ ví & đơn hàng`
                  : tgStatus?.botConfigured === false
                    ? 'Bot Telegram chưa được cấu hình'
                    : 'Dùng chung ví, thanh toán VietQR và nhận tin hàng mới'}
              </p>
            </div>
            {tgStatus?.linked ? (
              <div className="flex shrink-0 items-center gap-2">
                {tgStatus.botUsername && (
                  <a
                    href={`https://t.me/${tgStatus.botUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Mở bot
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setActiveSheet('tg_unlink')}
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-500/10"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Ngắt
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={tgBusy || tgStatus?.botConfigured === false}
                onClick={() => void handleOpenTelegramLinkModal()}
                className="btn-primary inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <Link2 className="h-3.5 w-3.5" />
                {tgBusy ? 'Đang tạo...' : 'Kết nối'}
              </button>
            )}
          </div>

          {tgStatus?.linked && (
            <button
              type="button"
              disabled={tgBusy}
              onClick={() => void handleToggleTelegramNotify()}
              className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 sm:px-4 dark:hover:bg-white/[0.04]"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300">
                <BellRing className="h-4.5 w-4.5" />
              </span>
              <span className="min-w-0 flex-1 text-sm font-medium text-zinc-950 dark:text-zinc-100">
                Thông báo sản phẩm mới &amp; thêm tồn kho
              </span>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  tgStatus.notifyProducts
                    ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
                    : 'bg-zinc-500/10 text-zinc-600 dark:bg-zinc-700/60 dark:text-zinc-300'
                }`}
              >
                {tgStatus.notifyProducts ? 'Đang bật' : 'Đang tắt'}
              </span>
            </button>
          )}
        </div>
      </section>

      <SupportSection isLoggedIn supportConfig={supportConfig} />
      <PoliciesSection />

      <div className="pt-1">
        <button
          type="button"
          onClick={() => setActiveSheet('signout')}
          className="flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-4 text-sm font-semibold text-red-700 transition-colors hover:bg-red-500/15 active:bg-red-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 dark:border-red-400/25 dark:bg-red-500/12 dark:text-red-300 dark:hover:bg-red-500/20"
        >
          <LogOut className="h-4 w-4" />
          Đăng xuất
        </button>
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

      {activeSheet === 'tg_link' && tgTokenInfo && (
        <Modal
          title="Kết nối tài khoản Telegram"
          onClose={() => {
            setActiveSheet(null);
            setTgTokenInfo(null);
          }}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveSheet(null);
                  setTgTokenInfo(null);
                }}
                className="btn-secondary min-h-[42px] cursor-pointer px-4 text-sm"
              >
                Đóng
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Mã liên kết có hiệu lực 15 phút. Sau khi bấm <strong>Start</strong> trong Telegram, cửa sổ này sẽ tự cập nhật.
            </p>
            {tgTokenInfo.deepLinkUrl && (
              <a
                href={tgTokenInfo.deepLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm"
              >
                <Send className="h-4 w-4" />
                Mở Bot Telegram &amp; kết nối ngay
              </a>
            )}
            <div className="space-y-1.5 rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60">
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                Hoặc gửi lệnh sau cho bot{tgTokenInfo.botUsername ? ` @${tgTokenInfo.botUsername}` : ''}:
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="font-code text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                  /link {tgTokenInfo.shortCode}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyLinkCode()}
                  className="btn-secondary inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
                >
                  {copiedLinkCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedLinkCode ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {activeSheet === 'tg_confirm' && tgPreview && (
        <Modal
          title="Xác nhận kết nối Telegram"
          onClose={() => {
            if (tgBusy) return;
            clearTelegramLinkQueryToken();
            setTgQueryToken(null);
            setTgPreview(null);
            setActiveSheet(null);
          }}
          footer={
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end">
              <button
                type="button"
                disabled={tgBusy}
                onClick={() => {
                  clearTelegramLinkQueryToken();
                  setTgQueryToken(null);
                  setTgPreview(null);
                  setActiveSheet(null);
                }}
                className="btn-secondary min-h-[44px] cursor-pointer px-4 text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={tgBusy}
                onClick={() => void handleConfirmTelegramFromWeb()}
                className="btn-primary min-h-[44px] cursor-pointer px-5 text-sm"
              >
                {tgBusy ? 'Đang kết nối...' : 'Xác nhận kết nối'}
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Bạn muốn gắn tài khoản Telegram{' '}
              <strong className="text-zinc-950 dark:text-zinc-100">
                {tgPreview.telegramUsername ? `@${tgPreview.telegramUsername}` : tgPreview.telegramName}
              </strong>{' '}
              vào tài khoản Web <strong className="font-code">@{user.username}</strong>?
            </p>
            {sheetError && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                {sheetError}
              </p>
            )}
          </div>
        </Modal>
      )}

      {activeSheet === 'tg_unlink' && (
        <Modal
          title="Ngắt kết nối Telegram?"
          onClose={() => {
            if (!tgBusy) setActiveSheet(null);
          }}
          footer={
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end">
              <button
                type="button"
                disabled={tgBusy}
                onClick={() => setActiveSheet(null)}
                className="btn-secondary min-h-[44px] cursor-pointer px-4 text-sm"
              >
                Giữ lại
              </button>
              <button
                type="button"
                disabled={tgBusy}
                onClick={() => void handleConfirmTelegramUnlink()}
                className="btn-danger min-h-[44px] cursor-pointer px-5 text-sm"
              >
                {tgBusy ? 'Đang ngắt...' : 'Ngắt kết nối'}
              </button>
            </div>
          }
        >
          <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
            Sau khi ngắt kết nối, bạn sẽ không thể dùng ví hoặc xem đơn hàng từ tài khoản Telegram này cho tới khi kết nối lại.
          </p>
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
            Bạn chắc chắn muốn đăng xuất?
          </p>
        </Modal>
      )}
    </div>
  );
}
