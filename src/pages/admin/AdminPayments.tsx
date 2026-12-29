import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateTime, formatVnd } from '../../lib/format.ts';
import { Link } from '../../lib/router.tsx';

interface InboxEvent {
  id: string;
  amountVnd: number;
  bankTimestampMs: number;
  assignedByAdmin: boolean;
  username: string | null;
  orderId: string | null;
  orderCode: string | null;
}

export function AdminPayments() {
  const [inbox, setInbox] = useState<InboxEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<{ events: InboxEvent[] }>('/api/admin/payments/inbox')
      .then((res) => setInbox(res.events))
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải được lịch sử nhận tiền'));
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-[#0F172A]">Thanh toán</h1>

      <div className="card-surface p-5 space-y-3">
        <p className="text-sm text-[#526075]">
          Tài khoản nhận tiền và các khoản chưa rõ của ai được quản lý chung cho Tiệm Digital và Tiệm Digital Flow.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/hub/payments" className="btn-primary px-4 py-2 text-sm">Xem mọi giao dịch</a>
          <a href="/api/hub/bank" className="btn-secondary px-4 py-2 text-sm">Cài tài khoản nhận tiền</a>
        </div>
      </div>

      <div className="card-surface overflow-x-auto">
        <div className="border-b border-[#E4E8EF] px-4 py-3 text-sm font-semibold">Tiền đã nhận ở Tiệm Digital</div>
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
            <tr>
              <th className="px-4 py-3">Thời gian</th>
              <th className="px-4 py-3">Khách</th>
              <th className="px-4 py-3">Dùng cho</th>
              <th className="px-4 py-3 text-right">Số tiền</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF2F6]">
            {inbox?.map((ev) => (
              <tr key={ev.id}>
                <td className="px-4 py-3 text-xs text-[#526075]">{formatDateTime(ev.bankTimestampMs)}</td>
                <td className="px-4 py-3 text-xs">{ev.username ?? '—'}</td>
                <td className="px-4 py-3 text-xs">
                  {ev.orderId ? (
                    <Link to={`/orders/${ev.orderId}`} className="font-semibold text-[#0B6E4F] hover:underline">
                      Đơn {ev.orderCode}
                    </Link>
                  ) : (
                    'Ví'
                  )}
                  {ev.assignedByAdmin && <span className="text-[#64748B]"> · admin gán</span>}
                </td>
                <td className="px-4 py-3 text-right font-mono-num font-semibold">{formatVnd(ev.amountVnd)}</td>
              </tr>
            ))}
            {!inbox?.length && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-[#526075]">
                  {error ?? (inbox ? 'Chưa nhận khoản nào.' : 'Đang tải...')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
