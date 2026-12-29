import { useEffect, useState } from 'react';
import { Copy, Check, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { formatCountdown, formatVnd } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { showToast } from '../lib/toast.ts';

interface PaymentIntentView {
  id: string;
  kind: 'order' | 'wallet_topup';
  orderId: string | null;
  status: string;
  originalVnd: number;
  discountVnd: number;
  payableVnd: number;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  qrUrl: string;
  expiresAt: number;
}

/** Trang chờ chuyển khoản VietQR với bộ đếm ngược, nền trắng cố định cho mã QR để dễ quét ở chế độ tối. */
export function PaymentWaitingPage({ intentId }: { intentId: string }) {
  const { navigate } = useRouter();
  const { refreshMe } = useAuth();
  const [intent, setIntent] = useState<PaymentIntentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await apiRequest<{ paymentIntent: PaymentIntentView }>(
          `/api/payments/intents/${intentId}`,
        );
        if (!active) return;
        setIntent(res.paymentIntent);
        if (res.paymentIntent.status === 'matched') {
          await refreshMe();
          if (res.paymentIntent.kind === 'order' && res.paymentIntent.orderId) {
            navigate(`/orders/${res.paymentIntent.orderId}`, true);
          } else {
            navigate('/wallet', true);
          }
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Không tải được phiếu thanh toán');
      }
    };
    void load();
    const poll = window.setInterval(() => void load(), 3000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, [intentId, navigate, refreshMe]);

  const copyText = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    showToast('Đã sao chép vào bộ nhớ tạm.');
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  if (error) {
    return (
      <div className="card-surface mx-auto max-w-lg space-y-3 p-8 text-center">
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        <Link to="/" className="btn-secondary inline-flex px-4 py-2 text-sm">
          Quay lại trang chủ
        </Link>
      </div>
    );
  }
  if (!intent) {
    return <div className="card-surface mx-auto h-80 max-w-2xl animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />;
  }

  const remainingMs = Math.max(0, intent.expiresAt - nowMs);
  const expired = remainingMs === 0 || intent.status === 'expired';
  const progressPct = Math.min(100, (remainingMs / (15 * 60 * 1000)) * 100);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="card-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 bg-zinc-50 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-zinc-800/80 dark:bg-zinc-950/60">
          <div>
            <h1 className="text-lg font-bold text-zinc-950 dark:text-zinc-50">
              {intent.kind === 'order' ? 'Thanh toán đơn hàng qua VietQR' : 'Nạp tiền ví qua VietQR'}
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Vui lòng chuyển <strong>chính xác số tiền</strong> bên dưới để hệ thống tự khớp.
            </p>
          </div>
          {!expired ? (
            <span className="font-mono-num inline-flex items-center gap-1.5 rounded-full border border-cyan-500/25 bg-cyan-500/10 px-3 py-1 text-sm font-semibold text-cyan-700 dark:border-cyan-400/25 dark:bg-cyan-400/15 dark:text-cyan-300">
              <Clock className="h-4 w-4" />
              {formatCountdown(remainingMs)}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" />
              Đã hết hạn
            </span>
          )}
        </div>

        <div className="h-1 bg-zinc-200 dark:bg-zinc-800">
          <div
            className="h-full bg-gradient-to-r from-cyan-500 to-sky-500 transition-all duration-1000"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="grid grid-cols-1 gap-5 p-4 sm:grid-cols-2 sm:items-center sm:gap-6 sm:p-6">
          <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
            <img
              src={intent.qrUrl}
              alt="Mã VietQR thanh toán"
              className="h-56 w-56 object-contain"
            />
            <span className="mt-2 text-xs text-zinc-500">Quét bằng ứng dụng ngân hàng bất kỳ</span>
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl border border-cyan-500/25 bg-cyan-500/10 p-4 dark:border-cyan-400/25 dark:bg-cyan-400/10">
              <div className="flex items-center justify-between text-xs font-medium text-cyan-700 dark:text-cyan-300">
                <span>Số tiền cần chuyển</span>
                {intent.discountVnd > 0 && (
                  <span className="font-mono-num rounded-md bg-white px-1.5 py-0.5 font-semibold text-cyan-700 dark:bg-zinc-950 dark:text-cyan-300">
                    −{intent.discountVnd}₫
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="font-price text-2xl font-bold text-zinc-950 dark:text-zinc-50">
                  {formatVnd(intent.payableVnd)}
                </span>
                <button
                  type="button"
                  onClick={() => void copyText('amount', String(intent.payableVnd))}
                  className="btn-secondary inline-flex min-h-[38px] cursor-pointer items-center gap-1 px-3 py-1.5 text-xs"
                >
                  {copiedKey === 'amount' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Chép
                </button>
              </div>
              {intent.kind === 'wallet_topup' && (
                <p className="mt-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                  Khi khớp đúng hạn, ví sẽ được cộng đủ{' '}
                  <strong className="font-mono-num">
                    {formatVnd(Math.max(intent.originalVnd, intent.payableVnd))}
                  </strong>
                  .
                </p>
              )}
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-zinc-500 dark:text-zinc-400">Ngân hàng</span>
                <span className="font-semibold text-zinc-950 dark:text-zinc-100">Nam A Bank</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Số tài khoản</span>
                <div className="flex items-center gap-2">
                  <span className="font-code font-semibold text-zinc-950 dark:text-zinc-100">
                    {intent.accountNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText('acc', intent.accountNumber)}
                    className="inline-flex min-h-[38px] cursor-pointer items-center px-2 text-xs font-medium text-cyan-600 hover:underline dark:text-cyan-400"
                  >
                    {copiedKey === 'acc' ? 'Đã chép' : 'Chép'}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-500 dark:text-zinc-400">Chủ tài khoản</span>
                <span className="font-semibold text-zinc-950 dark:text-zinc-100">{intent.accountName}</span>
              </div>
            </div>

            {intent.status === 'matched' ? (
              <div className="flex items-center gap-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" /> Đã nhận tiền, đang chuyển trang...
              </div>
            ) : expired ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                Phiếu đã quá 15 phút, vui lòng không chuyển nữa. Nếu bạn đã chuyển đúng hạn, hãy đợi thêm vài phút để ngân hàng báo tiền. Tiền chuyển sau hạn sẽ được admin kiểm tra rồi mới cộng cho bạn.
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                Trang tự động kiểm tra mỗi 3 giây. Sau khi chuyển tiền thành công, bạn sẽ được chuyển ngay tới đơn hàng hoặc ví.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-center gap-3">
        <Link
          to={intent.kind === 'order' && intent.orderId ? `/orders/${intent.orderId}` : '/wallet'}
          className="btn-secondary px-4 py-2 text-sm"
        >
          {intent.kind === 'order' ? 'Xem đơn hàng' : 'Về ví'}
        </Link>
      </div>
    </div>
  );
}
