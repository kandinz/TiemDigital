import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Clock, RefreshCw, ShoppingBag } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { apiRequest } from '../../lib/api.ts';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_STYLES,
  PURCHASE_STATUS_LABELS,
  formatDateTime,
  formatVnd,
} from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
import { useAdminContext } from './AdminLayout.tsx';
import {
  DataTable,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  PageHeader,
  ROW_BUTTON_CLASS,
  StatCard,
  useTableSort,
} from './adminParts.tsx';

interface AdminOrderRow {
  id: string;
  orderCode: string;
  userUsername: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalVnd: number;
  costTotalVnd: number;
  profitVnd: number;
  createdAt: number;
}

interface AdminOrderDetail {
  order: AdminOrderRow;
  items: Array<{
    id: string;
    product_name: string;
    quantity: number;
    delivered_quantity: number;
    customer_input_value: string | null;
  }>;
  supplierPurchases: Array<{
    id: string;
    supplier_code: string;
    purchase_key: string;
    status: string;
    retry_count: number;
    last_error: string | null;
  }>;
}

/** Trang quản lý đơn hàng, lợi nhuận từng đơn, thử giao lại tự động và giao tay. */
export function AdminOrders() {
  const { refreshBadges } = useAdminContext();
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [deliverText, setDeliverText] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [supplierChecked, setSupplierChecked] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiRequest<{ orders: AdminOrderRow[] }>(`/api/admin/orders${qs}`);
      setOrders(res.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được đơn hàng');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((o) =>
      `${o.orderCode} ${o.userUsername}`.toLowerCase().includes(q),
    );
  }, [orders, search]);

  const sorted = useTableSort(filtered, [
    (o) => o.createdAt,
    (o) => o.userUsername,
    (o) => o.status,
    (o) => o.totalVnd,
    (o) => o.costTotalVnd,
    (o) => o.profitVnd,
    null,
  ]);

  const stats = useMemo(() => {
    const paid = orders.filter((o) => o.paymentStatus === 'paid');
    const pending = orders.filter((o) => o.status === 'preparing' || o.status === 'partial').length;
    const rev = paid.reduce((s, o) => s + o.totalVnd, 0);
    const prof = paid.reduce((s, o) => s + o.profitVnd, 0);
    return { total: orders.length, pending, rev, prof };
  }, [orders]);

  const openDetail = async (id: string) => {
    try {
      const res = await apiRequest<AdminOrderDetail>(`/api/admin/orders/${id}`);
      setDetail(res);
      setSelectedItemId(res.items[0]?.id ?? '');
      setDeliverText('');
      setSupplierChecked(false);
    } catch (err) {
      showError(err);
    }
  };

  const hasUnverifiedPurchase =
    detail?.supplierPurchases.some((p) => p.status === 'escalated_ticket') ?? false;
  const canManualDeliver = Boolean(
    detail && detail.order.paymentStatus === 'paid' && detail.order.status !== 'delivered',
  );

  const handleRetry = async (id: string) => {
    if (retrying) return;
    setRetrying(true);
    try {
      const res = await apiRequest<{ status: string; waitingUnits: number }>(
        `/api/admin/orders/${id}/retry-fulfillment`,
        { method: 'POST', body: JSON.stringify({ supplierChecked }) },
      );
      showToast(
        res.waitingUnits > 0
          ? `Đang chờ NCC trả kết quả cho ${res.waitingUnits} món, hệ thống không mua thêm phần này.`
          : `Đã thử giao lại đơn hàng (${ORDER_STATUS_LABELS[res.status] ?? res.status}).`,
      );
      await load();
      await openDetail(id);
      await refreshBadges();
    } catch (err) {
      showError(err);
    } finally {
      setRetrying(false);
    }
  };

  const handleManualDeliver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !selectedItemId) return;
    const payloads = deliverText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (payloads.length === 0) return;
    try {
      await apiRequest(`/api/admin/orders/${detail.order.id}/manual-deliver`, {
        method: 'POST',
        body: JSON.stringify({ orderItemId: selectedItemId, payloads }),
      });
      showToast(`Đã giao tay ${payloads.length} món.`);
      setDeliverText('');
      await load();
      await openDetail(detail.order.id);
      await refreshBadges();
    } catch (err) {
      showError(err);
    }
  };

  return (
    <>
      <PageHeader
        title="Đơn hàng & lợi nhuận"
        description="100 đơn hàng mới nhất kèm doanh thu, giá vốn thực tế và nhật ký gọi NCC."
      >
        <button type="button" onClick={() => void load()} className={ROW_BUTTON_CLASS}>
          <RefreshCw className="h-3.5 w-3.5" /> Làm mới
        </button>
      </PageHeader>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Tổng đơn" value={String(stats.total)} icon={ShoppingBag} tone="active" />
        <StatCard
          label="Chờ giao / một phần"
          value={String(stats.pending)}
          icon={Clock}
          tone={stats.pending > 0 ? 'warning' : 'good'}
        />
        <StatCard label="Doanh thu đã thu" value={formatVnd(stats.rev)} icon={Banknote} tone="active" />
        <StatCard label="Lãi gộp" value={formatVnd(stats.prof)} icon={CheckCircle2} tone="good" />
      </div>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm mã đơn, username..." />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="input-field w-full sm:w-48"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="pending_payment">Chờ thanh toán</option>
          <option value="preparing">Đang chuẩn bị</option>
          <option value="partial">Giao một phần</option>
          <option value="delivered">Đã giao</option>
          <option value="cancelled">Đã hủy</option>
        </select>
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading />}
      {!loading && !error && filtered.length === 0 && (
        <EmptyState message="Không có đơn hàng nào khớp bộ lọc." />
      )}
      {!loading && !error && filtered.length > 0 && (
        <DataTable
          className="mt-4"
          minWidth={780}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: 'Mã đơn' },
            { label: 'Khách hàng' },
            { label: 'Trạng thái' },
            { label: 'Doanh thu', numeric: true },
            { label: 'Giá vốn', numeric: true },
            { label: 'Lãi', numeric: true },
            { label: 'Chi tiết', hidden: true, sortable: false },
          ]}
        >
          {sorted.rows.map((o) => (
            <tr key={o.id}>
              <td className="py-3.5 pr-4">
                <div className="font-mono-num text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                  {o.orderCode}
                </div>
                <div className="text-[11px] text-zinc-500">{formatDateTime(o.createdAt)}</div>
              </td>
              <td className="py-3.5 pr-4 text-xs text-zinc-700 dark:text-zinc-300">
                <div>{o.userUsername}</div>
                <div className="text-[11px] text-zinc-400">
                  {o.paymentMethod === 'wallet' ? 'Ví' : 'VietQR'} ·{' '}
                  {o.paymentStatus === 'paid' ? 'Đã trả' : 'Chưa trả'}
                </div>
              </td>
              <td className="py-3.5 pr-4">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    ORDER_STATUS_STYLES[o.status] ?? ''
                  }`}
                >
                  {ORDER_STATUS_LABELS[o.status] ?? o.status}
                </span>
              </td>
              <td className="font-mono-num py-3.5 pr-4 text-right text-xs">{formatVnd(o.totalVnd)}</td>
              <td className="font-mono-num py-3.5 pr-4 text-right text-xs text-zinc-500">
                {formatVnd(o.costTotalVnd)}
              </td>
              <td className="font-mono-num py-3.5 pr-4 text-right text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                {formatVnd(o.profitVnd)}
              </td>
              <td className="py-3.5 text-right">
                <button type="button" onClick={() => void openDetail(o.id)} className={ROW_BUTTON_CLASS}>
                  Chi tiết
                </button>
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      {detail && (
        <Modal
          title={`Đơn ${detail.order.orderCode}`}
          onClose={() => setDetail(null)}
          size="lg"
          onSubmit={canManualDeliver ? handleManualDeliver : undefined}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Đóng
              </button>
              {canManualDeliver && (
                <button type="submit" className="btn-primary cursor-pointer px-4 py-2 text-sm">
                  Giao tay ngay
                </button>
              )}
            </div>
          }
        >
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950/60">
                <div className="text-zinc-500">Khách hàng</div>
                <div className="mt-0.5 font-semibold">{detail.order.userUsername}</div>
              </div>
              <div className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950/60">
                <div className="text-zinc-500">Doanh thu</div>
                <div className="font-mono-num mt-0.5 font-semibold">
                  {formatVnd(detail.order.totalVnd)}
                </div>
              </div>
              <div className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950/60">
                <div className="text-zinc-500">Giá vốn</div>
                <div className="font-mono-num mt-0.5 font-semibold">
                  {formatVnd(detail.order.costTotalVnd)}
                </div>
              </div>
              <div className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950/60">
                <div className="text-zinc-500">Lợi nhuận</div>
                <div className="font-mono-num mt-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                  {formatVnd(detail.order.profitVnd)}
                </div>
              </div>
            </div>

            <div className="space-y-2 text-sm">
              {detail.items.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60"
                >
                  <div className="font-semibold">
                    {item.product_name} ({item.delivered_quantity}/{item.quantity})
                  </div>
                  {item.customer_input_value && (
                    <div className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
                      Thông tin khách nhập:{' '}
                      <strong className="font-mono-num">{item.customer_input_value}</strong>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {detail.supplierPurchases.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Nhật ký gọi NCC
                </h3>
                {detail.supplierPurchases.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-zinc-200 p-3 text-xs dark:border-zinc-800"
                  >
                    <div>
                      <strong>{p.supplier_code}</strong> ·{' '}
                      {PURCHASE_STATUS_LABELS[p.status] ?? p.status} · retry: {p.retry_count}
                    </div>
                    <div className="font-mono-num text-zinc-500">purchase_key: {p.purchase_key}</div>
                    {p.last_error && (
                      <div className="mt-0.5 text-red-600 dark:text-red-400">{p.last_error}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {detail.order.paymentStatus === 'paid' && detail.order.status !== 'delivered' && (
              <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                {hasUnverifiedPurchase && (
                  <label className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300">
                    <input
                      type="checkbox"
                      checked={supplierChecked}
                      onChange={(e) => setSupplierChecked(e.target.checked)}
                      className="mt-0.5"
                    />
                    Có lần mua chưa rõ kết quả. Tôi đã kiểm tra trên trang NCC và chắc chắn lần đó không mua được hàng.
                  </label>
                )}
                <button
                  type="button"
                  disabled={retrying || (hasUnverifiedPurchase && !supplierChecked)}
                  onClick={() => void handleRetry(detail.order.id)}
                  className={ROW_BUTTON_CLASS}
                >
                  <RefreshCw className="h-3.5 w-3.5" />{' '}
                  {retrying ? 'Đang giao lại...' : 'Thử giao lại tự động (kho / NCC)'}
                </button>
                <div className="space-y-2">
                  <select
                    value={selectedItemId}
                    onChange={(e) => setSelectedItemId(e.target.value)}
                    className="input-field"
                  >
                    {detail.items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.product_name}
                      </option>
                    ))}
                  </select>
                  <textarea
                    required
                    rows={3}
                    value={deliverText}
                    onChange={(e) => setDeliverText(e.target.value)}
                    placeholder="Dán tài khoản/key giao tay (mỗi dòng 1 món)..."
                    className="input-field font-mono-num text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
