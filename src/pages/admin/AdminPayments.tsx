import { useEffect, useMemo, useState } from 'react';
import { Banknote, CreditCard, ExternalLink, Landmark } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateTime, formatVnd } from '../../lib/format.ts';
import { Link } from '../../lib/router.tsx';
import {
  ADMIN_CARD_CLASS,
  DataTable,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  PageHeader,
  StatCard,
  useTableSort,
} from './adminParts.tsx';

interface InboxEvent {
  id: string;
  amountVnd: number;
  bankTimestampMs: number;
  assignedByAdmin: boolean;
  username: string | null;
  orderId: string | null;
  orderCode: string | null;
}

/** Trang theo dõi thanh toán chuyển khoản đồng bộ từ Hub dùng chung giữa Tiệm Digital và TD Flow. */
export function AdminPayments() {
  const [inbox, setInbox] = useState<InboxEvent[] | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<{ events: InboxEvent[] }>('/api/admin/payments/inbox')
      .then((res) => setInbox(res.events))
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải được lịch sử nhận tiền'));
  }, []);

  const filtered = useMemo(() => {
    if (!inbox) return [];
    const q = search.trim().toLowerCase();
    if (!q) return inbox;
    return inbox.filter((ev) =>
      `${ev.username ?? ''} ${ev.orderCode ?? ''}`.toLowerCase().includes(q),
    );
  }, [inbox, search]);

  const sorted = useTableSort(filtered, [
    (e) => e.bankTimestampMs,
    (e) => e.username,
    (e) => e.orderCode ?? 'Ví',
    (e) => e.amountVnd,
  ]);

  const totalReceived = useMemo(
    () => (inbox ?? []).reduce((sum, ev) => sum + Number(ev.amountVnd || 0), 0),
    [inbox],
  );

  return (
    <>
      <PageHeader
        title="Thanh toán"
        description="Tài khoản nhận tiền và các khoản chưa khớp được quản lý chung tại Hub với Tiệm Digital Flow."
      >
        <a href="/api/hub/payments" className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm">
          Xem mọi giao dịch <ExternalLink className="h-3.5 w-3.5" />
        </a>
        <a href="/api/hub/bank" className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm">
          <Landmark className="h-3.5 w-3.5" /> Cài tài khoản nhận tiền
        </a>
      </PageHeader>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:max-w-xl">
        <StatCard
          label="Số khoản đã nhận"
          value={String(inbox?.length ?? 0)}
          icon={CreditCard}
          tone="active"
        />
        <StatCard
          label="Tổng tiền ghi nhận"
          value={formatVnd(totalReceived)}
          icon={Banknote}
          tone="good"
        />
      </div>

      <div className="mt-5 flex">
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm khách hàng, mã đơn..." />
      </div>

      {error && <LoadError message={error} onRetry={() => window.location.reload()} />}
      {!inbox && !error && <Loading />}
      {inbox && filtered.length === 0 && (
        <EmptyState message="Chưa có khoản tiền nào được ghi nhận ở Tiệm Digital." />
      )}
      {inbox && filtered.length > 0 && (
        <div className="mt-4">
          <div className={`${ADMIN_CARD_CLASS} overflow-hidden`}>
            <div className="border-b border-zinc-200 px-5 py-3 text-xs font-semibold text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              Tiền đã nhận ở Tiệm Digital
            </div>
            <DataTable
              embedded
              minWidth={560}
              sort={sorted.sort}
              onSort={sorted.toggle}
              columns={[
                { label: 'Thời gian' },
                { label: 'Khách' },
                { label: 'Dùng cho' },
                { label: 'Số tiền', numeric: true },
              ]}
            >
              {sorted.rows.map((ev) => (
                <tr key={ev.id}>
                  <td className="whitespace-nowrap py-3.5 pr-4 text-xs text-zinc-500 dark:text-zinc-400">
                    {formatDateTime(ev.bankTimestampMs)}
                  </td>
                  <td className="py-3.5 pr-4 text-xs font-medium">{ev.username ?? '—'}</td>
                  <td className="py-3.5 pr-4 text-xs">
                    {ev.orderId ? (
                      <Link
                        to="/admin/orders"
                        className="font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
                      >
                        Đơn {ev.orderCode}
                      </Link>
                    ) : (
                      'Nạp ví'
                    )}
                    {ev.assignedByAdmin && (
                      <span className="ml-1.5 rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        admin gán
                      </span>
                    )}
                  </td>
                  <td className="font-mono-num py-3.5 text-right text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    {formatVnd(ev.amountVnd)}
                  </td>
                </tr>
              ))}
            </DataTable>
          </div>
        </div>
      )}
    </>
  );
}
