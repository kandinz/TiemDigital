import { useEffect, useState } from 'react';
import { Copy, Check, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { formatCountdown, formatVnd } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';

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
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  if (error) {
    return (
      <div className="card-surface mx-auto max-w-lg p-8 text-center space-y-3">
        <p className="text-sm text-[#9B1C1C]">{error}</p>
        <Link to="/" className="btn-secondary inline-flex px-4 py-2 text-sm">Quay lại trang chủ</Link>
      </div>
    );
  }
  if (!intent) {
    return <div className="card-surface mx-auto h-80 max-w-2xl animate-pulse" />;
  }

  const remainingMs = Math.max(0, intent.expiresAt - nowMs);
  const expired = remainingMs === 0 || intent.status === 'expired';
  const progressPct = Math.min(100, (remainingMs / (15 * 60 * 1000)) * 100);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="card-surface overflow-hidden">
        <div className="border-b border-[#E4E8EF] bg-[#F7F8FA] px-6 py-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#0F172A]">
              {intent.kind === 'order' ? 'Thanh toán đơn hàng qua Nam A Bank' : 'Nạp tiền ví qua Nam A Bank'}
            </h1>
            <p className="text-xs text-[#526075]">
              Vui lòng chuyển <strong>chính xác số tiền lẻ</strong> bên dưới để hệ thống tự khớp.
            </p>
          </div>
          {!expired ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF5F1] px-3 py-1 font-mono-num text-sm font-semibold text-[#0B6E4F]">
              <Clock className="h-4 w-4" />
              {formatCountdown(remainingMs)}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF4E6] px-3 py-1 text-xs font-semibold text-[#9A5104]">
              <AlertTriangle className="h-4 w-4" />
              Đã hết hạn
            </span>
          )}
        </div>

        <div className="h-1 bg-[#E4E8EF]">
          <div
            className="h-full bg-[#0B6E4F] transition-all duration-1000"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 p-6 sm:grid-cols-2 sm:items-center">
          <div className="flex flex-col items-center justify-center rounded-xl border border-[#E4E8EF] bg-white p-4">
            <img
              src={intent.qrUrl}
              alt="Mã VietQR Nam A Bank"
              className="w-56 h-56 object-contain"
            />
            <span className="mt-2 text-xs text-[#526075]">Quét bằng ứng dụng ngân hàng bất kỳ</span>
          </div>

          <div className="space-y-4">
            <div className="rounded-lg bg-[#EAF5F1] border border-[#B6DFD1] p-3.5">
              <div className="flex items-center justify-between text-xs text-[#0B6E4F]">
                <span>Số tiền cần chuyển</span>
                {intent.discountVnd > 0 && (
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono-num font-semibold">
                    −{intent.discountVnd}₫
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="font-mono-num text-2xl font-bold text-[#0F172A]">
                  {formatVnd(intent.payableVnd)}
                </span>
                <button
                  type="button"
                  onClick={() => void copyText('amount', String(intent.payableVnd))}
                  className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs cursor-pointer"
                >
                  {copiedKey === 'amount' ? <Check className="h-3.5 w-3.5 text-[#0B6E4F]" /> : <Copy className="h-3.5 w-3.5" />}
                  Chép
                </button>
              </div>
              {intent.kind === 'wallet_topup' && (
                <p className="mt-1 text-xs text-[#1E3A2F]">
                  Khi khớp đúng hạn, ví sẽ được cộng đủ <strong className="font-mono-num">{formatVnd(Math.max(intent.originalVnd, intent.payableVnd))}</strong>.
                </p>
              )}
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-[#526075]">Ngân hàng</span>
                <span className="font-semibold text-[#0F172A]">Nam A Bank</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#526075]">Số tài khoản</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num font-semibold text-[#0F172A]">{intent.accountNumber}</span>
                  <button
                    type="button"
                    onClick={() => void copyText('acc', intent.accountNumber)}
                    className="text-xs text-[#0B6E4F] hover:underline cursor-pointer"
                  >
                    {copiedKey === 'acc' ? 'Đã chép' : 'Chép'}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#526075]">Chủ tài khoản</span>
                <span className="font-semibold text-[#0F172A]">{intent.accountName}</span>
              </div>
            </div>

            {intent.status === 'matched' ? (
              <div className="flex items-center gap-2 text-sm text-[#0B6E4F] font-medium">
                <CheckCircle2 className="h-4 w-4" /> Đã nhận tiền, đang chuyển trang...
              </div>
            ) : expired ? (
              <div className="rounded-lg border border-[#F6D7A8] bg-[#FEF4E6] p-3 text-xs text-[#9A5104]">
                Phiếu đã quá 15 phút, vui lòng không chuyển nữa. Nếu bạn đã chuyển đúng hạn, hãy đợi thêm vài phút để ngân hàng báo tiền. Tiền chuyển sau hạn sẽ được admin kiểm tra rồi mới cộng cho bạn.
              </div>
            ) : (
              <p className="text-xs text-[#526075]">
                Trang tự động kiểm tra mỗi 3 giây. Sau khi chuyển tiền thành công, bạn sẽ được chuyển ngay tới đơn hàng hoặc ví.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-center gap-3">
        <Link to={intent.kind === 'order' && intent.orderId ? `/orders/${intent.orderId}` : '/wallet'} className="btn-secondary px-4 py-2 text-sm">
          {intent.kind === 'order' ? 'Xem đơn hàng' : 'Về ví'}
        </Link>
      </div>
    </div>
  );
}
