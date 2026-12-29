import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { ORDER_STATUS_LABELS, formatDateTime, formatVnd } from '../../lib/format.ts';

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

export function AdminOrders() {
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [deliverText, setDeliverText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
    const res = await apiRequest<{ orders: AdminOrderRow[] }>(`/api/admin/orders${qs}`);
    setOrders(res.orders);
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: string) => {
    const res = await apiRequest<AdminOrderDetail>(`/api/admin/orders/${id}`);
    setDetail(res);
    setSelectedItemId(res.items[0]?.id ?? '');
    setDeliverText('');
  };

  const handleRetry = async (id: string) => {
    const res = await apiRequest<{ status: string }>(`/api/admin/orders/${id}/retry-fulfillment`, { method: 'POST' });
    setFeedback(`Đã thử giao lại đơn hàng (trạng thái mới: ${ORDER_STATUS_LABELS[res.status] ?? res.status}).`);
    await load();
    await openDetail(id);
  };

  const handleManualDeliver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !selectedItemId) return;
    const payloads = deliverText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    await apiRequest(`/api/admin/orders/${detail.order.id}/manual-deliver`, {
      method: 'POST',
      body: JSON.stringify({ orderItemId: selectedItemId, payloads }),
    });
    setFeedback(`Đã giao tay ${payloads.length} món.`);
    setDeliverText('');
    await load();
    await openDetail(detail.order.id);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-[#0F172A]">Đơn hàng &amp; lợi nhuận</h1>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input-field w-48">
          <option value="">Tất cả trạng thái</option>
          <option value="pending_payment">Chờ thanh toán</option>
          <option value="preparing">Đang chuẩn bị</option>
          <option value="partial">Giao một phần</option>
          <option value="delivered">Đã giao</option>
        </select>
      </div>

      {feedback && <div className="rounded-lg border border-[#B6DFD1] bg-[#EAF5F1] px-4 py-2 text-sm text-[#0B6E4F]">{feedback}</div>}

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
            <tr>
              <th className="px-4 py-3">Mã đơn</th>
              <th className="px-4 py-3">Khách hàng</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3 text-right">Doanh thu</th>
              <th className="px-4 py-3 text-right">Giá vốn</th>
              <th className="px-4 py-3 text-right">Lãi</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF2F6]">
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="px-4 py-3">
                  <div className="font-mono-num font-semibold text-[#0F172A]">{o.orderCode}</div>
                  <div className="text-xs text-[#526075]">{formatDateTime(o.createdAt)}</div>
                </td>
                <td className="px-4 py-3 text-xs text-[#334155]">{o.userUsername}</td>
                <td className="px-4 py-3 text-xs">{ORDER_STATUS_LABELS[o.status] ?? o.status}</td>
                <td className="px-4 py-3 text-right font-mono-num">{formatVnd(o.totalVnd)}</td>
                <td className="px-4 py-3 text-right font-mono-num text-[#526075]">{formatVnd(o.costTotalVnd)}</td>
                <td className="px-4 py-3 text-right font-mono-num font-semibold text-[#0B6E4F]">{formatVnd(o.profitVnd)}</td>
                <td className="px-4 py-3 text-right">
                  <button type="button" onClick={() => void openDetail(o.id)} className="text-xs font-semibold text-[#0B6E4F] hover:underline cursor-pointer">Chi tiết</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4">
          <div className="card-surface max-h-[85vh] w-full max-w-2xl overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-mono-num text-lg font-bold text-[#0F172A]">Đơn {detail.order.orderCode}</h2>
              <button type="button" onClick={() => setDetail(null)} className="btn-secondary px-3 py-1 text-xs cursor-pointer">Đóng</button>
            </div>

            <div className="space-y-2 text-sm">
              {detail.items.map((item) => (
                <div key={item.id} className="rounded-lg bg-[#F7F8FA] p-3">
                  <div className="font-semibold">{item.product_name} ({item.delivered_quantity}/{item.quantity})</div>
                  {item.customer_input_value && (
                    <div className="text-xs text-[#334155]">Thông tin khách nhập: <strong className="font-mono-num">{item.customer_input_value}</strong></div>
                  )}
                </div>
              ))}
            </div>

            {detail.supplierPurchases.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase text-[#526075]">Nhật ký gọi NCC</h3>
                {detail.supplierPurchases.map((p) => (
                  <div key={p.id} className="rounded-lg border border-[#E4E8EF] p-3 text-xs">
                    <div><strong>{p.supplier_code}</strong> · {p.status} · retry: {p.retry_count}</div>
                    <div className="font-mono-num text-[#526075]">purchase_key: {p.purchase_key}</div>
                    {p.last_error && <div className="text-[#9B1C1C]">{p.last_error}</div>}
                  </div>
                ))}
              </div>
            )}

            {detail.order.paymentStatus === 'paid' && detail.order.status !== 'delivered' && (
              <div className="space-y-3 border-t border-[#EFF2F6] pt-4">
                <button type="button" onClick={() => void handleRetry(detail.order.id)} className="btn-secondary px-3 py-1.5 text-xs cursor-pointer">
                  Thử giao lại tự động (kho / NCC)
                </button>
                <form onSubmit={handleManualDeliver} className="space-y-2">
                  <select value={selectedItemId} onChange={(e) => setSelectedItemId(e.target.value)} className="input-field">
                    {detail.items.map((item) => <option key={item.id} value={item.id}>{item.product_name}</option>)}
                  </select>
                  <textarea required rows={3} value={deliverText} onChange={(e) => setDeliverText(e.target.value)} placeholder="Dán tài khoản/key giao tay (mỗi dòng 1 món)..." className="input-field font-mono-num text-xs" />
                  <button type="submit" className="btn-primary px-4 py-2 text-xs cursor-pointer">Giao tay ngay</button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
