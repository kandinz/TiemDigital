import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Copy, Check, ShieldAlert, QrCode } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_STYLES,
  formatDateTime,
  formatVnd,
  formatWarrantySummary,
} from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';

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

export function OrderDetailPage({ orderId }: { orderId: string }) {
  const { navigate } = useRouter();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [claimUnitId, setClaimUnitId] = useState<string | null>(null);
  const [claimReason, setClaimReason] = useState('login_failed');
  const [claimDescription, setClaimDescription] = useState('');
  const [claimFile, setClaimFile] = useState<File | null>(null);
  const [claimSubmitting, setClaimSubmitting] = useState(false);

  const loadOrder = useCallback(async () => {
    try {
      const res = await apiRequest<{ order: OrderDetail }>(`/api/orders/${orderId}`);
      setOrder(res.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được đơn hàng');
    }
  }, [orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  // Đơn trả bằng chuyển khoản được giao ở lượt cron kế tiếp, chậm nhất khoảng một phút sau khi nhận tiền.
  const delivering = order?.status === 'preparing';
  useEffect(() => {
    if (!delivering) return;
    const poll = window.setInterval(() => void loadOrder(), 10_000);
    return () => window.clearInterval(poll);
  }, [delivering, loadOrder]);

  const handleCopy = async (id: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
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
      <div className="card-surface p-8 text-center space-y-3">
        <p className="text-sm text-[#9B1C1C]">{error}</p>
        <Link to="/orders" className="btn-secondary inline-flex px-4 py-2 text-sm">Quay lại</Link>
      </div>
    );
  }
  if (!order) {
    return <div className="card-surface h-64 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link to="/orders" className="inline-flex items-center gap-1.5 text-sm text-[#526075] hover:text-[#0F172A]">
            <ArrowLeft className="h-4 w-4" /> Danh sách đơn hàng
          </Link>
          <h1 className="flex items-center gap-3 text-2xl font-bold text-[#0F172A]">
            <span className="font-mono-num">{order.orderCode}</span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                ORDER_STATUS_STYLES[order.status] ?? ''
              }`}
            >
              {ORDER_STATUS_LABELS[order.status] ?? order.status}
            </span>
          </h1>
          <p className="text-xs text-[#526075]">
            Đặt lúc {formatDateTime(order.createdAt)} · Tổng tiền:{' '}
            <strong className="font-mono-num text-[#0F172A]">{formatVnd(order.totalVnd)}</strong>
          </p>
        </div>

        {order.paymentStatus === 'unpaid' && order.paymentIntent && (
          <Link to={`/pay/${order.paymentIntent.id}`} className="btn-primary inline-flex items-center gap-2 px-4 py-2.5 text-sm">
            <QrCode className="h-4 w-4" /> Mở mã QR thanh toán
          </Link>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-4 py-3 text-sm text-[#9B1C1C]">
          {error}
        </div>
      )}

      {order.items.map((item) => (
        <section key={item.id} className="card-surface p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#EFF2F6] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                {item.productName} <span className="text-[#526075] font-normal">× {item.quantity}</span>
              </h2>
              <p className="text-xs text-[#526075]">
                {formatWarrantySummary(item.warrantyType, item.warrantyDuration)} · Đã giao{' '}
                <strong className="font-mono-num">{item.deliveredQuantity}/{item.quantity}</strong>
              </p>
              {item.customerInputValue && (
                <p className="mt-1 text-xs text-[#334155]">
                  Thông tin bạn cung cấp: <span className="font-mono-num">{item.customerInputValue}</span>
                </p>
              )}
            </div>
            <div className="font-mono-num text-base font-semibold text-[#0F172A]">
              {formatVnd(item.unitPriceVnd * item.quantity)}
            </div>
          </div>

          {item.deliveredUnits.length === 0 ? (
            <div className="rounded-lg bg-[#F7F8FA] border border-[#E4E8EF] p-4 text-sm text-[#526075]">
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
                return (
                  <div
                    key={unit.id}
                    className={`rounded-xl border p-4 space-y-2.5 ${
                      unit.status === 'replaced'
                        ? 'border-[#E4E8EF] bg-[#F7F8FA] opacity-75'
                        : 'border-[#D5DCE6] bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#0F172A]">
                        Món #{idx + 1} {unit.status === 'replaced' ? '(Đã đổi mới)' : ''}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-[#EAF5F1] px-2.5 py-0.5 text-[#0B6E4F] font-medium">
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
                            className="inline-flex items-center gap-1 rounded-full border border-[#F7C3C3] bg-[#FDEEEE] px-2.5 py-0.5 font-semibold text-[#9B1C1C] cursor-pointer"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" /> Báo lỗi
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="flex-1 overflow-x-auto rounded-lg bg-[#0F172A] px-3 py-2 font-mono-num text-xs text-white">
                        {unit.payload ? (isShown ? unit.payload : '••••••••••••••••••••••••') : 'Không thể giải mã'}
                      </div>
                      <button
                        type="button"
                        onClick={() => setRevealed((prev) => ({ ...prev, [unit.id]: !prev[unit.id] }))}
                        className="btn-secondary p-2 cursor-pointer"
                        title={isShown ? 'Ẩn' : 'Hiện'}
                      >
                        {isShown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                      {unit.payload && (
                        <button
                          type="button"
                          onClick={() => void handleCopy(unit.id, unit.payload!)}
                          className="btn-secondary p-2 cursor-pointer"
                          title="Chép"
                        >
                          {copiedId === unit.id ? (
                            <Check className="h-4 w-4 text-[#0B6E4F]" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ))}

      {claimUnitId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4">
          <form onSubmit={handleSubmitClaim} className="card-surface w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-bold text-[#0F172A]">Gửi yêu cầu bảo hành</h3>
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
              <label className="text-sm font-medium">Ảnh chụp màn hình (tùy chọn, PNG/JPG/WebP ≤ 5MB)</label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setClaimFile(e.target.files?.[0] ?? null)}
                className="text-xs text-[#526075]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setClaimUnitId(null)}
                className="btn-secondary px-4 py-2 text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button type="submit" disabled={claimSubmitting} className="btn-primary px-4 py-2 text-sm cursor-pointer">
                {claimSubmitting ? 'Đang gửi...' : 'Gửi ticket bảo hành'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
