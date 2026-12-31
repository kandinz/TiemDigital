import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { Modal } from '../components/Modal.tsx';
import { apiRequest } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_STYLES,
  formatDateTime,
  formatVnd,
  formatWarrantySummary,
} from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { showError, showToast } from '../lib/toast.ts';

interface DeliveredUnit {
  id: string;
  payload: string | null;
  status: string;
  replacedByItemId: string | null;
  warrantyType: string;
  warrantyExpiresAt: number | null;
  remainingWarrantyDays: number | null;
  deliveredAt: number;
}

interface OrderDetail {
  id: string;
  orderCode: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalVnd: number;
  paidAt: number | null;
  deliveredAt: number | null;
  createdAt: number;
  paymentIntent: { id: string; status: string; payableVnd: number } | null;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    deliveredQuantity: number;
    unitPriceVnd: number;
    warrantyType: string;
    warrantyDuration: number;
    warrantyTerms: string;
    customerInputValue: string | null;
    deliveredUnits: DeliveredUnit[];
  }>;
}

/** Trang chi tiết đơn hàng tối ưu đọc và sao chép tài khoản/key trên mobile kèm gửi ticket bảo hành. */
export function OrderDetailPage({ orderId }: { orderId: string }) {
  const { navigate } = useRouter();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [checkingOrder, setCheckingOrder] = useState(false);
  const [claimUnitId, setClaimUnitId] = useState<string | null>(null);
  const [claimReason, setClaimReason] = useState('login_failed');
  const [claimDescription, setClaimDescription] = useState('');
  const [claimFile, setClaimFile] = useState<File | null>(null);
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadOrder = useCallback(
    async (manual = false) => {
      if (manual) setCheckingOrder(true);
      try {
        const res = await apiRequest<{ order: OrderDetail }>(`/api/orders/${orderId}`);
        setOrder(res.order);
        setError(null);
        if (manual && res.order.status === 'preparing') {
          showToast('Đơn vẫn đang được xử lý tự động, vui lòng chờ thêm chút.');
        }
      } catch (err) {
        if (manual) {
          showError(err, 'Không kiểm tra được trạng thái đơn hàng');
        } else {
          setError(err instanceof Error ? err.message : 'Không tải được đơn hàng');
        }
      } finally {
        if (manual) setCheckingOrder(false);
      }
    },
    [orderId],
  );

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  // Đơn trả bằng chuyển khoản được giao ở lượt cron kế tiếp, chậm nhất khoảng một phút sau khi nhận tiền.
  const delivering = order?.status === 'preparing';
  useEffect(() => {
    if (!delivering) return;
    const poll = window.setInterval(() => void loadOrder(), 10_000);
    const handleVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadOrder();
      }
    };
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [delivering, loadOrder]);

  const handleCopy = async (id: string, value: string, toastMessage = 'Đã sao chép thông tin giao hàng.') => {
    try {
      await copyTextToClipboard(value);
      setCopiedId(id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
        copyTimerRef.current = null;
      }, 1500);
      showToast(toastMessage);
    } catch (err) {
      showError(err, 'Không thể sao chép. Vui lòng nhấn giữ nội dung để chép thủ công.');
    }
  };

  const handleSubmitClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimUnitId || !order) return;
    setClaimSubmitting(true);
    setError(null);
    try {
      const created = await apiRequest<{ ticket: { id: string } }>('/api/tickets', {
        method: 'POST',
        body: JSON.stringify({
          category: 'warranty_claim',
          subject: `Báo lỗi bảo hành đơn ${order.orderCode}`,
          description: claimDescription.trim(),
          reasonCode: claimReason,
          orderId: order.id,
          deliveredItemId: claimUnitId,
        }),
      });
      if (claimFile) {
        const fd = new FormData();
        fd.append('file', claimFile);
        await apiRequest(`/api/tickets/${created.ticket.id}/attachments`, {
          method: 'POST',
          body: fd,
        });
      }
      setClaimUnitId(null);
      setClaimDescription('');
      setClaimFile(null);
      navigate(`/tickets/${created.ticket.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không gửi được yêu cầu bảo hành');
    } finally {
      setClaimSubmitting(false);
    }
  };

  if (error && !order) {
    return (
      <div className="card-surface mx-auto max-w-md space-y-3 p-8 text-center">
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        <Link to="/orders" className="btn-secondary inline-flex min-h-[44px] items-center px-4 py-2 text-sm">
          Quay lại
        </Link>
      </div>
    );
  }
  if (!order) {
    return <div className="card-surface h-64 animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />;
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="space-y-1.5">
        <Link
          to="/orders"
          className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Danh sách đơn hàng
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-code text-xl font-bold text-zinc-950 sm:text-2xl dark:text-zinc-50">
            {order.orderCode}
          </h1>
          <button
            type="button"
            aria-label="Sao chép mã đơn hàng"
            onClick={() => void handleCopy('order-code', order.orderCode, 'Đã sao chép mã đơn hàng.')}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {copiedId === 'order-code' ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                <span>Đã chép</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Chép mã</span>
              </>
            )}
          </button>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              ORDER_STATUS_STYLES[order.status] ?? ''
            }`}
          >
            {ORDER_STATUS_LABELS[order.status] ?? order.status}
          </span>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Đặt lúc {formatDateTime(order.createdAt)} · Tổng tiền:{' '}
          <strong className="font-price text-zinc-900 dark:text-zinc-100">
            {formatVnd(order.totalVnd)}
          </strong>
        </p>
      </div>

      {order.paymentStatus === 'unpaid' && order.paymentIntent && (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-amber-400/30 dark:bg-amber-400/10">
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-amber-900 dark:text-amber-200">
              Đơn hàng chưa thanh toán
            </div>
            <p className="text-xs text-amber-800/90 dark:text-amber-200/80">
              Hoàn tất chuyển khoản để hệ thống xuất key/tài khoản tự động ngay cho bạn.
            </p>
          </div>
          <Link
            to={`/pay/${order.paymentIntent.id}`}
            className="btn-primary inline-flex min-h-[46px] w-full shrink-0 items-center justify-center gap-2 px-5 text-sm sm:w-auto"
          >
            <QrCode className="h-4 w-4" />
            <span>Mở mã QR thanh toán ({formatVnd(order.paymentIntent.payableVnd)})</span>
          </Link>
        </div>
      )}

      {delivering && (
        <div className="flex flex-col gap-3 rounded-2xl border border-sky-500/25 bg-sky-500/10 px-4 py-3 text-sm text-sky-800 sm:flex-row sm:items-center sm:justify-between dark:border-sky-400/25 dark:bg-sky-400/10 dark:text-sky-200">
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span>Đơn hàng đang được hệ thống xuất tự động (tự làm mới mỗi 10 giây)...</span>
          </div>
          <button
            type="button"
            disabled={checkingOrder}
            onClick={() => void loadOrder(true)}
            className="btn-secondary inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-semibold"
          >
            {checkingOrder ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{checkingOrder ? 'Đang tải...' : 'Kiểm tra ngay'}</span>
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {order.items.map((item) => {
        const activePayloads = item.deliveredUnits
          .filter((unit) => unit.status === 'active' && Boolean(unit.payload))
          .map((unit) => unit.payload as string);
        const copyAllKey = `all-${item.id}`;

        return (
          <section key={item.id} className="card-surface space-y-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-200/80 pb-3 dark:border-zinc-800/80">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-zinc-950 dark:text-zinc-100">
                  {item.productName}{' '}
                  <span className="font-normal text-zinc-500 dark:text-zinc-400">× {item.quantity}</span>
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {formatWarrantySummary(item.warrantyType, item.warrantyDuration)} · Đã giao{' '}
                  <strong className="font-price text-zinc-900 dark:text-zinc-100">
                    {item.deliveredQuantity}/{item.quantity}
                  </strong>
                </p>
                {item.customerInputValue && (
                  <p className="mt-1 break-all text-xs text-zinc-600 dark:text-zinc-300">
                    Thông tin bạn cung cấp:{' '}
                    <span className="font-code font-medium">{item.customerInputValue}</span>
                  </p>
                )}
              </div>
              <div className="flex flex-col items-end gap-2">
                <div className="font-price text-base font-semibold text-zinc-950 dark:text-zinc-100">
                  {formatVnd(item.unitPriceVnd * item.quantity)}
                </div>
                {activePayloads.length >= 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        copyAllKey,
                        activePayloads.join('\n'),
                        `Đã sao chép tất cả ${activePayloads.length} món.`,
                      )
                    }
                    className={`btn-secondary inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 px-3 text-xs font-semibold ${
                      copiedId === copyAllKey
                        ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        : ''
                    }`}
                  >
                    {copiedId === copyAllKey ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        <span>Đã chép tất cả</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Chép tất cả ({activePayloads.length})</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {item.deliveredUnits.length === 0 ? (
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/50 dark:text-zinc-400">
                {order.paymentStatus === 'unpaid'
                  ? 'Đơn chưa thanh toán. Sau khi chuyển khoản thành công, hàng sẽ xuất hiện tại đây.'
                  : 'Đơn đang được chuẩn bị. Nếu là hàng giao tay hoặc gặp sự cố, bạn có thể theo dõi trong mục Ticket.'}
              </div>
            ) : (
              <div className="space-y-3">
                {item.deliveredUnits.map((unit, idx) => {
                  const isShown = Boolean(revealed[unit.id]);
                  const warrantyActive =
                    unit.warrantyType === 'lifetime' ||
                    (unit.warrantyType !== 'none' && (unit.remainingWarrantyDays ?? 0) > 0);
                  const isCopied = copiedId === unit.id;

                  return (
                    <div
                      key={unit.id}
                      className={`space-y-3 rounded-2xl border p-3.5 sm:p-4 ${
                        unit.status === 'replaced'
                          ? 'border-zinc-200 bg-zinc-50 opacity-75 dark:border-zinc-800 dark:bg-zinc-950/40'
                          : 'border-zinc-200 bg-white dark:border-zinc-700/80 dark:bg-zinc-950/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                          Món #{idx + 1} {unit.status === 'replaced' ? '(Đã đổi mới)' : ''}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 font-medium text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300">
                            {unit.warrantyType === 'lifetime'
                              ? 'Bảo hành trọn đời'
                              : unit.warrantyType === 'none'
                                ? 'Không bảo hành'
                                : (unit.remainingWarrantyDays ?? 0) > 0
                                  ? `Còn ${unit.remainingWarrantyDays} ngày BH`
                                  : 'Hết hạn BH'}
                          </span>
                          {unit.status === 'active' && warrantyActive && (
                            <button
                              type="button"
                              onClick={() => setClaimUnitId(unit.id)}
                              className="inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-full border border-red-500/25 bg-red-500/10 px-2.5 py-0.5 font-semibold text-red-700 hover:bg-red-500/15 dark:border-red-400/25 dark:bg-red-400/15 dark:text-red-300"
                            >
                              <ShieldAlert className="h-3.5 w-3.5" /> Báo lỗi
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2.5 sm:flex sm:items-stretch sm:gap-2 sm:space-y-0">
                        <div
                          className={`font-code w-full min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 text-xs leading-relaxed text-cyan-200 ${
                            isShown ? 'whitespace-pre-wrap break-all select-all' : 'truncate select-none'
                          }`}
                        >
                          {unit.payload
                            ? isShown
                              ? unit.payload
                              : '••••••••••••••••••••••••'
                            : 'Không thể giải mã'}
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setRevealed((prev) => ({ ...prev, [unit.id]: !prev[unit.id] }))
                            }
                            className="btn-secondary flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-semibold sm:w-20"
                          >
                            {isShown ? (
                              <>
                                <EyeOff className="h-4 w-4 shrink-0" />
                                <span>Ẩn</span>
                              </>
                            ) : (
                              <>
                                <Eye className="h-4 w-4 shrink-0" />
                                <span>Hiện</span>
                              </>
                            )}
                          </button>
                          {unit.payload && (
                            <button
                              type="button"
                              onClick={() => void handleCopy(unit.id, unit.payload!)}
                              className={`btn-secondary flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-semibold sm:w-28 ${
                                isCopied
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/40 dark:text-emerald-300'
                                  : ''
                              }`}
                            >
                              {isCopied ? (
                                <>
                                  <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                                  <span>Đã chép</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-4 w-4 shrink-0" />
                                  <span>Sao chép</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}

      {claimUnitId && (
        <Modal
          title="Gửi yêu cầu bảo hành"
          onClose={() => setClaimUnitId(null)}
          onSubmit={handleSubmitClaim}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClaimUnitId(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={claimSubmitting}
                className="btn-primary cursor-pointer px-4 py-2 text-sm"
              >
                {claimSubmitting ? 'Đang gửi...' : 'Gửi ticket bảo hành'}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Lý do</label>
              <select
                value={claimReason}
                onChange={(e) => setClaimReason(e.target.value)}
                className="input-field"
              >
                <option value="login_failed">Không đăng nhập được / sai mật khẩu</option>
                <option value="subscription_lost">Mất gói bản quyền giữa chừng</option>
                <option value="key_invalid">Key báo lỗi khi kích hoạt</option>
                <option value="other">Lý do khác</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Mô tả chi tiết lỗi</label>
              <textarea
                required
                minLength={5}
                rows={3}
                value={claimDescription}
                onChange={(e) => setClaimDescription(e.target.value)}
                placeholder="Ghi rõ thông báo lỗi hoặc thời điểm gặp sự cố..."
                className="input-field"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">
                Ảnh chụp màn hình (tùy chọn, PNG/JPG/WebP ≤ 5MB)
              </label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setClaimFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-zinc-500 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-zinc-900 dark:text-zinc-400 dark:file:bg-zinc-800 dark:file:text-zinc-100"
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
