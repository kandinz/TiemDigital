import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { computePaymentProgressPct, getVietQrDownloadFilename } from '../lib/checkoutUtils.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import { formatCountdown, formatVnd } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { showError, showToast } from '../lib/toast.ts';

export interface PaymentIntentView {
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
  createdAt?: number;
  orderStatus?: string | null;
  fulfillmentReady?: boolean;
}

export interface PaymentWaitingContentProps {
  intent: PaymentIntentView;
  nowMs: number;
  copiedKey: string | null;
  qrLoaded: boolean;
  qrFailed: boolean;
  downloadingQr: boolean;
  checking: boolean;
  onCopy: (key: string, value: string, label: string) => void;
  onQrLoad: () => void;
  onQrError: () => void;
  onDownloadQr: () => void;
  onManualCheck: () => void;
}

const CHECK_THROTTLE_MS = 1500;

/** Giao diện hiển thị phiếu chờ chuyển khoản VietQR thuần túy để dễ kiểm thử và tái sử dụng. */
export function PaymentWaitingContent({
  intent,
  nowMs,
  copiedKey,
  qrLoaded,
  qrFailed,
  downloadingQr,
  checking,
  onCopy,
  onQrLoad,
  onQrError,
  onDownloadQr,
  onManualCheck,
}: PaymentWaitingContentProps) {
  const remainingMs = Math.max(0, intent.expiresAt - nowMs);
  const isMatched = intent.status === 'matched';
  const expired = remainingMs === 0 || intent.status === 'expired';
  const progressPct = computePaymentProgressPct(intent.createdAt, intent.expiresAt, nowMs);
  const isUrgent = !expired && remainingMs < 60_000;
  const isWarning = !expired && !isUrgent && remainingMs <= 3 * 60_000;

  const countdownBadgeClass = expired
    ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300'
    : isUrgent
      ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:border-red-400/30 dark:bg-red-400/15 dark:text-red-300'
      : isWarning
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300'
        : 'border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:border-cyan-400/25 dark:bg-cyan-400/15 dark:text-cyan-300';

  const progressBarClass = expired
    ? 'bg-amber-500'
    : isUrgent
      ? 'bg-red-500'
      : isWarning
        ? 'bg-amber-500'
        : 'bg-gradient-to-r from-cyan-500 to-sky-500';

  const stepThreeLabel = intent.kind === 'order' ? 'Nhận hàng' : 'Cộng vào ví';

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <ol
        aria-label="Tiến trình thanh toán"
        className="grid grid-cols-3 gap-2 rounded-2xl border border-zinc-200/80 bg-white px-3 py-2.5 text-[11px] font-medium dark:border-zinc-800 dark:bg-zinc-900/80"
      >
        <li className="flex items-center justify-center gap-1.5 text-emerald-700 dark:text-emerald-300">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15">
            <Check className="h-3 w-3" />
          </span>
          <span className="truncate">1. Tạo đơn</span>
        </li>
        <li
          className={`flex items-center justify-center gap-1.5 ${
            isMatched
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'font-semibold text-cyan-700 dark:text-cyan-300'
          }`}
        >
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
              isMatched
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-cyan-600 text-white dark:bg-cyan-400 dark:text-zinc-950'
            }`}
          >
            {isMatched ? <Check className="h-3 w-3" /> : '2'}
          </span>
          <span className="truncate">2. Chuyển khoản</span>
        </li>
        <li
          className={`flex items-center justify-center gap-1.5 ${
            isMatched
              ? 'font-semibold text-cyan-700 dark:text-cyan-300'
              : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
              isMatched
                ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
            }`}
          >
            3
          </span>
          <span className="truncate">3. {stepThreeLabel}</span>
        </li>
      </ol>

      <div className="card-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200/80 bg-zinc-50 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-zinc-800/80 dark:bg-zinc-950/60">
          <div className="min-w-0 space-y-1">
            <h1 className="text-base font-bold text-zinc-950 sm:text-lg dark:text-zinc-50">
              {intent.kind === 'order' ? 'Thanh toán đơn hàng VietQR' : 'Nạp tiền ví VietQR'}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span>Mã phiếu:</span>
              <span className="font-code rounded-md bg-zinc-200/70 px-1.5 py-0.5 font-semibold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                {intent.id}
              </span>
            </div>
          </div>

          <span
            className={`font-mono-num inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold sm:text-sm ${countdownBadgeClass}`}
          >
            {expired ? <AlertTriangle className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
            {expired ? 'Đã hết hạn' : formatCountdown(remainingMs)}
          </span>
        </div>

        <div className="h-1 bg-zinc-200 dark:bg-zinc-800">
          <div
            className={`h-full transition-all duration-1000 ${progressBarClass}`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="p-4 sm:p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start sm:gap-5">
            <div className="flex flex-col items-center rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
              <div className="relative flex h-56 w-56 items-center justify-center overflow-hidden rounded-xl bg-white">
                {!qrLoaded && !qrFailed && (
                  <div className="absolute inset-0 animate-pulse rounded-xl bg-zinc-200/70" />
                )}
                {qrFailed ? (
                  <div className="px-3 text-center text-xs text-zinc-500">
                    Không tải được ảnh QR. Vui lòng chuyển khoản thủ công theo thông tin bên cạnh.
                  </div>
                ) : (
                  <img
                    src={intent.qrUrl}
                    alt="Mã VietQR thanh toán"
                    onLoad={onQrLoad}
                    onError={onQrError}
                    className={`h-56 w-56 object-contain transition-all ${
                      expired ? 'blur-[3px] opacity-35 select-none' : ''
                    } ${qrLoaded ? 'opacity-100' : 'opacity-0'}`}
                  />
                )}
                {expired && (
                  <div className="absolute inset-0 flex items-center justify-center p-3">
                    <span className="rounded-xl border border-amber-500/40 bg-white/95 px-3 py-2 text-center text-xs font-bold text-amber-800 shadow-sm">
                      Mã QR đã hết hạn · Không chuyển khoản
                    </span>
                  </div>
                )}
              </div>

              {!expired && !qrFailed && (
                <div className="mt-3 w-full space-y-1.5">
                  <button
                    type="button"
                    disabled={downloadingQr}
                    onClick={onDownloadQr}
                    className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm font-semibold text-zinc-900 transition-colors hover:bg-zinc-100 disabled:opacity-60"
                  >
                    {downloadingQr ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>{downloadingQr ? 'Đang lưu ảnh QR...' : 'Lưu ảnh QR'}</span>
                  </button>
                  <p className="text-center text-[11px] leading-snug text-zinc-500">
                    Mở app ngân hàng → Quét QR → Chọn ảnh từ thư viện
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="space-y-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950/50">
                <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  Thông tin chuyển khoản tay
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500 dark:text-zinc-400">Ngân hàng</span>
                  <span className="font-semibold text-zinc-950 dark:text-zinc-100">Nam A Bank</span>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-zinc-200/70 pt-2.5 dark:border-zinc-800/80">
                  <div className="min-w-0">
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">Số tài khoản</div>
                    <div className="font-code truncate text-sm font-bold text-zinc-950 dark:text-zinc-100">
                      {intent.accountNumber}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCopy('acc', intent.accountNumber, 'số tài khoản')}
                    className={`btn-secondary inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1 px-3 text-xs font-semibold ${
                      copiedKey === 'acc' ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300' : ''
                    }`}
                  >
                    {copiedKey === 'acc' ? (
                      <>
                        <Check className="h-3.5 w-3.5" /> Đã chép
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Chép
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-zinc-200/70 pt-2.5 dark:border-zinc-800/80">
                  <span className="text-zinc-500 dark:text-zinc-400">Chủ tài khoản</span>
                  <span className="text-right font-semibold text-zinc-950 dark:text-zinc-100">
                    {intent.accountName}
                  </span>
                </div>

                <div className="border-t border-zinc-200/70 pt-2.5 dark:border-zinc-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                        <span>Số tiền</span>
                        {intent.discountVnd > 0 && (
                          <span className="font-mono-num rounded-md bg-cyan-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300">
                            −{formatVnd(intent.discountVnd)}
                          </span>
                        )}
                      </div>
                      <div className="font-price truncate text-base font-bold text-zinc-950 dark:text-zinc-50">
                        {formatVnd(intent.payableVnd)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCopy('amount', String(intent.payableVnd), 'số tiền cần chuyển')}
                      className={`btn-secondary inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1 px-3 text-xs font-semibold ${
                        copiedKey === 'amount' ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300' : ''
                      }`}
                    >
                      {copiedKey === 'amount' ? (
                        <>
                          <Check className="h-3.5 w-3.5" /> Đã chép
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" /> Chép
                        </>
                      )}
                    </button>
                  </div>
                  {intent.kind === 'wallet_topup' && (
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      Ví nhận đủ{' '}
                      <strong className="font-mono-num">
                        {formatVnd(Math.max(intent.originalVnd, intent.payableVnd))}
                      </strong>
                    </p>
                  )}
                </div>
              </div>

              {isMatched ? (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4.5 w-4.5 shrink-0" />
                  <span>Đã nhận tiền, đang chuyển trang...</span>
                </div>
              ) : expired ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                  {intent.kind === 'order'
                    ? 'Đơn hàng đã bị hủy do quá thời gian chờ chuyển khoản, vui lòng không chuyển nữa. Nếu bạn đã chuyển khoản, tiền sau khi đối soát sẽ được cộng vào ví để bạn đặt lại đơn.'
                    : 'Phiếu nạp đã quá hạn, vui lòng không chuyển nữa. Nếu bạn đã chuyển khoản, tiền sau khi đối soát sẽ được cộng vào ví.'}
                </div>
              ) : (
                <div className="space-y-2.5 rounded-xl border border-zinc-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/70">
                  <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    </span>
                    <span>Tự động kiểm tra mỗi 3 giây và ngay khi bạn quay lại</span>
                  </div>
                  <button
                    type="button"
                    disabled={checking}
                    onClick={onManualCheck}
                    className="btn-secondary flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 px-4 text-sm font-semibold"
                  >
                    {checking ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    <span>{checking ? 'Đang kiểm tra...' : 'Tôi đã chuyển · Kiểm tra ngay'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-center">
        <Link
          to={intent.kind === 'order' && intent.orderId ? `/orders/${intent.orderId}` : '/wallet'}
          className="btn-secondary inline-flex min-h-[44px] items-center justify-center px-5 text-sm"
        >
          {intent.kind === 'order' ? 'Xem đơn hàng' : 'Về ví'}
        </Link>
        <Link
          to="/"
          className="btn-secondary inline-flex min-h-[44px] items-center justify-center px-5 text-sm"
        >
          Tiếp tục mua sắm
        </Link>
      </div>
    </div>
  );
}

/** Trang chờ chuyển khoản VietQR tối ưu cho điện thoại với lưu ảnh QR, chép một chạm và tự kiểm tra khi quay lại. */
export function PaymentWaitingPage({ intentId }: { intentId: string }) {
  const { navigate } = useRouter();
  const { refreshMe } = useAuth();
  const [intent, setIntent] = useState<PaymentIntentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrLoaded, setQrLoaded] = useState(false);
  const [qrFailed, setQrFailed] = useState(false);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [checking, setChecking] = useState(false);
  const lastCheckAtRef = useRef(0);
  const activeRef = useRef(true);
  const redirectedRef = useRef(false);
  const expiredSyncedIdRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    setQrLoaded(false);
    setQrFailed(false);
  }, [intent?.qrUrl]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadIntent = useCallback(
    async (options: { manual?: boolean; force?: boolean } = {}) => {
      const { manual = false, force = false } = options;
      const now = Date.now();
      if (!force && !manual && now - lastCheckAtRef.current < CHECK_THROTTLE_MS) {
        return;
      }
      lastCheckAtRef.current = now;
      if (manual) setChecking(true);
      try {
        const res = await apiRequest<{ paymentIntent: PaymentIntentView }>(
          `/api/payments/intents/${intentId}`,
        );
        if (!activeRef.current) return;
        setIntent(res.paymentIntent);
        setError(null);
        if (res.paymentIntent.status === 'matched') {
          const readyToNavigate =
            res.paymentIntent.kind !== 'order' || res.paymentIntent.fulfillmentReady !== false;
          if (readyToNavigate && !redirectedRef.current) {
            redirectedRef.current = true;
            await refreshMe();
            if (!activeRef.current) return;
            if (res.paymentIntent.kind === 'order' && res.paymentIntent.orderId) {
              navigate(`/orders/${res.paymentIntent.orderId}`, true);
            } else {
              navigate('/wallet', true);
            }
          }
        } else if (manual && res.paymentIntent.status === 'pending') {
          showToast('Chưa thấy giao dịch mới — hệ thống vẫn đang tự động kiểm tra mỗi 3 giây.');
        }
      } catch (err) {
        if (!activeRef.current) return;
        if (manual) {
          showError(err, 'Không kiểm tra được trạng thái thanh toán');
        } else {
          setError(err instanceof Error ? err.message : 'Không tải được phiếu thanh toán');
        }
      } finally {
        if (manual && activeRef.current) {
          setChecking(false);
        }
      }
    },
    [intentId, navigate, refreshMe],
  );

  useEffect(() => {
    activeRef.current = true;
    redirectedRef.current = false;
    void loadIntent({ force: true });
    return () => {
      activeRef.current = false;
    };
  }, [loadIntent]);

  const remainingMs = intent ? Math.max(0, intent.expiresAt - nowMs) : 0;
  const isMatched = intent?.status === 'matched';
  const awaitingFulfillment = Boolean(
    isMatched && intent?.kind === 'order' && intent.fulfillmentReady === false,
  );
  const expired = intent ? remainingMs === 0 || intent.status === 'expired' : false;

  useEffect(() => {
    if (!intent || isMatched || !expired || intent.status !== 'pending') return;
    if (expiredSyncedIdRef.current === intent.id) return;
    expiredSyncedIdRef.current = intent.id;
    void loadIntent({ force: true });
  }, [intent, isMatched, expired, loadIntent]);

  useEffect(() => {
    if (!intent || (isMatched && !awaitingFulfillment) || expired) return;
    const pollIntervalMs = awaitingFulfillment ? 1000 : 3000;
    const poll = window.setInterval(
      () => void loadIntent({ force: awaitingFulfillment }),
      pollIntervalMs,
    );
    const handleVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadIntent({ force: awaitingFulfillment });
      }
    };
    const handleFocus = () => {
      void loadIntent({ force: awaitingFulfillment });
    };
    document.addEventListener('visibilitychange', handleVisible);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', handleVisible);
      window.removeEventListener('focus', handleFocus);
    };
  }, [intent, isMatched, awaitingFulfillment, expired, loadIntent]);

  const copyText = async (key: string, value: string, label = 'vào bộ nhớ tạm') => {
    try {
      await copyTextToClipboard(value);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
        copyTimerRef.current = null;
      }, 1500);
      showToast(`Đã sao chép ${label}.`);
    } catch (err) {
      showError(err, 'Không thể sao chép. Vui lòng nhấn giữ để chép thủ công.');
    }
  };

  const handleDownloadQr = async () => {
    if (!intent || downloadingQr || expired) return;
    setDownloadingQr(true);
    try {
      const response = await fetch(intent.qrUrl);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = getVietQrDownloadFilename(intent.id);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      showToast('Đã lưu ảnh QR — mở app ngân hàng và chọn ảnh từ thư viện để quét.');
    } catch {
      window.open(intent.qrUrl, '_blank', 'noopener,noreferrer');
      showToast('Đã mở ảnh QR — nhấn giữ ảnh để lưu vào máy.');
    } finally {
      setDownloadingQr(false);
    }
  };

  if (error && !intent) {
    return (
      <div className="card-surface mx-auto max-w-lg space-y-3 p-8 text-center">
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        <Link to="/" className="btn-secondary inline-flex min-h-[44px] items-center px-4 py-2 text-sm">
          Quay lại trang chủ
        </Link>
      </div>
    );
  }
  if (!intent) {
    return (
      <div className="card-surface mx-auto h-80 max-w-2xl animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />
    );
  }

  return (
    <PaymentWaitingContent
      intent={intent}
      nowMs={nowMs}
      copiedKey={copiedKey}
      qrLoaded={qrLoaded}
      qrFailed={qrFailed}
      downloadingQr={downloadingQr}
      checking={checking}
      onCopy={(key, value, label) => void copyText(key, value, label)}
      onQrLoad={() => setQrLoaded(true)}
      onQrError={() => setQrFailed(true)}
      onDownloadQr={() => void handleDownloadQr()}
      onManualCheck={() => void loadIntent({ manual: true, force: true })}
    />
  );
}
