import { useEffect, useState } from 'react';
import { Package, ArrowRight } from 'lucide-react';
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

/** Danh sách đơn hàng đã đặt của người dùng hiện tại. */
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
      <div className="card-surface mx-auto max-w-md space-y-3 p-8 text-center">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Vui lòng đăng nhập để xem đơn hàng.</p>
        <button type="button" onClick={() => navigate('/auth')} className="btn-primary cursor-pointer px-5 py-2.5 text-sm">
          Đăng nhập
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
            Đơn hàng của bạn
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Theo dõi trạng thái thanh toán, nhận key/tài khoản và gửi bảo hành từng món.
          </p>
        </div>
        <Link to="/" className="btn-secondary px-4 py-2 text-sm">
          Mua thêm
        </Link>
      </div>

      <div className="card-surface overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">Đang tải đơn hàng...</div>
        ) : orders.length === 0 ? (
          <div className="space-y-2 p-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
            <Package className="mx-auto h-8 w-8 text-zinc-400" />
            <p>Bạn chưa có đơn hàng nào.</p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-zinc-200/70 md:hidden dark:divide-zinc-800/80">
              {orders.map((order) => (
                <Link
                  key={order.id}
                  to={`/orders/${order.id}`}
                  className="block space-y-2.5 p-4 transition-colors active:bg-zinc-50 dark:active:bg-white/[0.03]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-code text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                      {order.orderCode}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                        ORDER_STATUS_STYLES[order.status] ?? ''
                      }`}
                    >
                      {ORDER_STATUS_LABELS[order.status] ?? order.status}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    {formatDateTime(order.createdAt)} · {order.paymentMethod === 'wallet' ? 'Ví' : 'VietQR'} ·{' '}
                    {order.paymentStatus === 'paid' ? 'Đã trả' : 'Chưa trả'}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="font-price text-base font-bold text-zinc-950 dark:text-zinc-50">
                      {formatVnd(order.totalVnd)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 dark:text-cyan-400">
                      Xem chi tiết
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>

            <div className="scrollbar-thin hidden overflow-x-auto md:block">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                  <tr>
                    <th className="px-5 py-3 font-medium">Mã đơn</th>
                    <th className="px-5 py-3 font-medium">Ngày tạo</th>
                    <th className="px-5 py-3 font-medium">Thanh toán</th>
                    <th className="px-5 py-3 font-medium">Trạng thái</th>
                    <th className="px-5 py-3 text-right font-medium">Tổng tiền</th>
                    <th className="px-5 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/80">
                  {orders.map((order) => (
                    <tr
                      key={order.id}
                      className="transition-colors hover:bg-zinc-50 dark:hover:bg-white/[0.03]"
                    >
                      <td className="font-code px-5 py-3.5 font-semibold text-zinc-950 dark:text-zinc-100">
                        {order.orderCode}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-zinc-500 dark:text-zinc-400">
                        {formatDateTime(order.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-zinc-600 dark:text-zinc-300">
                        {order.paymentMethod === 'wallet' ? 'Ví' : 'VietQR'} ·{' '}
                        {order.paymentStatus === 'paid' ? 'Đã trả' : 'Chưa trả'}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                            ORDER_STATUS_STYLES[order.status] ?? ''
                          }`}
                        >
                          {ORDER_STATUS_LABELS[order.status] ?? order.status}
                        </span>
                      </td>
                      <td className="font-price px-5 py-3.5 text-right font-semibold text-zinc-950 dark:text-zinc-100">
                        {formatVnd(order.totalVnd)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Link
                          to={`/orders/${order.id}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
                        >
                          Chi tiết
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
