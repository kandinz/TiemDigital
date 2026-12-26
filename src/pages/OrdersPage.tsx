import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { ORDER_STATUS_LABELS, ORDER_STATUS_STYLES, formatDateTime, formatVnd } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';

interface OrderSummary {
  id: string;
  orderCode: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalVnd: number;
  createdAt: number;
}

export function OrdersPage() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    void apiRequest<{ orders: OrderSummary[] }>('/api/orders')
      .then((res) => setOrders(res.orders))
      .finally(() => setLoading(false));
  }, [user]);

  if (!user) {
    return (
      <div className="card-surface p-8 text-center space-y-3">
        <p className="text-sm text-[#526075]">Vui lòng đăng nhập để xem đơn hàng.</p>
        <button type="button" onClick={() => navigate('/auth')} className="btn-primary px-4 py-2 text-sm cursor-pointer">
          Đăng nhập
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-[#0F172A]">Đơn hàng của bạn</h1>
        <Link to="/" className="btn-secondary px-3.5 py-2 text-sm">Mua thêm</Link>
      </div>

      <div className="card-surface overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-[#526075]">Đang tải đơn hàng...</div>
        ) : orders.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-sm text-[#526075]">
            <Package className="mx-auto h-7 w-7 text-[#94A3B8]" />
            <p>Bạn chưa có đơn hàng nào.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
                <tr>
                  <th className="px-5 py-3">Mã đơn</th>
                  <th className="px-5 py-3">Ngày tạo</th>
                  <th className="px-5 py-3">Thanh toán</th>
                  <th className="px-5 py-3">Trạng thái</th>
                  <th className="px-5 py-3 text-right">Tổng tiền</th>
                  <th className="px-5 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFF2F6]">
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-[#F7F8FA]/60">
                    <td className="px-5 py-3 font-mono-num font-semibold text-[#0F172A]">{order.orderCode}</td>
                    <td className="px-5 py-3 text-xs text-[#526075]">{formatDateTime(order.createdAt)}</td>
                    <td className="px-5 py-3 text-[#526075]">
                      {order.paymentMethod === 'wallet' ? 'Ví' : 'QR Nam A Bank'} ·{' '}
                      {order.paymentStatus === 'paid' ? 'Đã trả' : 'Chưa trả'}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                          ORDER_STATUS_STYLES[order.status] ?? ''
                        }`}
                      >
                        {ORDER_STATUS_LABELS[order.status] ?? order.status}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right font-mono-num font-semibold text-[#0F172A]">
                      {formatVnd(order.totalVnd)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Link to={`/orders/${order.id}`} className="text-sm font-semibold text-[#0B6E4F] hover:underline">
                        Chi tiết
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
