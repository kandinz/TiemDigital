import { useCallback, useEffect, useState } from 'react';
import {
  Banknote,
  LifeBuoy,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Truck,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_STYLES,
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_PRIORITY_STYLES,
  formatDateTime,
  formatVnd,
} from '../../lib/format.ts';
import { Link } from '../../lib/router.tsx';
import {
  ADMIN_CARD_CLASS,
  AlertList,
  DailyRevenueChart,
  DataTable,
  FactList,
  LoadError,
  Loading,
  PageHeader,
  ROW_BUTTON_CLASS,
  Section,
  StatCard,
  type AdminAlertItem,
  type DailySeriesPoint,
} from './adminParts.tsx';

type PeriodKey = 'day' | 'week' | 'month' | 'all';

const PERIOD_LABELS: Record<PeriodKey, { button: string; compare: string }> = {
  day: { button: 'Hôm nay', compare: 'so với hôm qua' },
  week: { button: '7 ngày', compare: 'so với 7 ngày trước' },
  month: { button: '30 ngày', compare: 'so với 30 ngày trước' },
  all: { button: 'Tất cả', compare: 'từ trước tới nay' },
};

interface PeriodStats {
  paidOrders: number;
  revenueVnd: number;
  costVnd: number;
  netProfitVnd: number;
  newUsers: number;
  walletTopupsVnd: number;
  ticketsOpened: number;
}

interface DashboardData {
  checkedAt: number;
  period: PeriodKey;
  metrics: {
    paidOrders: number;
    revenueVnd: number;
    costVnd: number;
    netWarrantyCostVnd: number;
    netProfitVnd: number;
    openTicketsTotal: number;
    openTicketsByCategory: Record<string, number>;
    pausedProducts: number;
  };
  current: PeriodStats;
  previous: PeriodStats;
  summary: {
    totalUsers: number;
    bannedUsers: number;
    totalWalletHeldVnd: number;
    totalProducts: number;
    activeProducts: number;
    lowStockProducts: number;
    totalSuppliers: number;
    activeSuppliers: number;
    configuredSuppliers: number;
    totalSupplierBalanceVnd: number;
    lowBalanceSuppliers: number;
    pendingOrders: number;
    uncertainPurchases: number;
  };
  dailySeries: DailySeriesPoint[];
  alerts: AdminAlertItem[];
  topProducts: Array<{ productId: string; productName: string; unitsSold: number; revenueVnd: number }>;
  recentOrders: Array<{
    id: string;
    orderCode: string;
    userUsername: string;
    status: string;
    paymentStatus: string;
    totalVnd: number;
    profitVnd: number;
    createdAt: number;
  }>;
  recentTickets: Array<{
    id: string;
    ticketCode: string;
    category: string;
    priority: string;
    subject: string;
    userUsername: string | null;
    createdAt: number;
  }>;
  latestReconciliation: {
    severity: string;
    checkedAt: number;
  } | null;
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / previous) * 100);
}

/** Trang tổng quan quản trị theo phong cách TD Flow với số liệu theo kỳ, cảnh báo, biểu đồ 14 ngày và bảng nhanh. */
export function AdminDashboard() {
  const [period, setPeriod] = useState<PeriodKey>('week');
  const [data, setData] = useState<DashboardData | null>(null);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (targetPeriod: PeriodKey) => {
    setFetching(true);
    setError(null);
    try {
      const res = await apiRequest<DashboardData>(`/api/admin/dashboard?period=${targetPeriod}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tải dữ liệu tổng quan');
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    void load(period);
  }, [load, period]);

  const showAll = period === 'all';
  const compareLabel = PERIOD_LABELS[period].compare;

  return (
    <>
      <PageHeader
        title="Tổng quan vận hành"
        description={
          data
            ? `Cập nhật lúc ${new Date(data.checkedAt).toLocaleTimeString('vi-VN')} · Đối soát ví gần nhất: ${
                data.latestReconciliation ? formatDateTime(data.latestReconciliation.checkedAt) : 'Chưa chạy'
              }`
            : 'Theo dõi doanh thu, lợi nhuận, tồn kho, nhà cung cấp và cảnh báo thời gian thực.'
        }
      >
        <div
          role="group"
          aria-label="Chọn kỳ thống kê"
          className="flex gap-1 rounded-xl border border-zinc-200 bg-white p-1 text-xs dark:border-zinc-800 dark:bg-zinc-900"
        >
          {(['day', 'week', 'month', 'all'] as PeriodKey[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={period === key}
              onClick={() => setPeriod(key)}
              className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors sm:px-3 ${
                period === key
                  ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10'
              }`}
            >
              {PERIOD_LABELS[key].button}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={ROW_BUTTON_CLASS}
          disabled={fetching}
          onClick={() => void load(period)}
        >
          <RefreshCw aria-hidden className={`h-3.5 w-3.5 ${fetching ? 'motion-safe:animate-spin' : ''}`} />
          Làm mới
        </button>
      </PageHeader>

      {error && <LoadError message={error} onRetry={() => void load(period)} />}
      {!data && !error && <Loading label="Đang tải chỉ số vận hành..." />}

      {data && (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <StatCard
              label={showAll ? 'Tổng doanh thu đã thu' : 'Doanh thu kỳ này'}
              value={formatVnd(showAll ? data.metrics.revenueVnd : data.current.revenueVnd)}
              icon={Banknote}
              tone="active"
              delta={
                showAll
                  ? undefined
                  : {
                      pct: calcDeltaPct(data.current.revenueVnd, data.previous.revenueVnd),
                      label: compareLabel,
                    }
              }
              sub={showAll ? `${data.metrics.paidOrders} đơn đã thanh toán` : undefined}
            />
            <StatCard
              label={showAll ? 'Lợi nhuận ròng' : 'Lợi nhuận gộp kỳ này'}
              value={formatVnd(showAll ? data.metrics.netProfitVnd : data.current.netProfitVnd)}
              icon={TrendingUp}
              tone="good"
              delta={
                showAll
                  ? undefined
                  : {
                      pct: calcDeltaPct(data.current.netProfitVnd, data.previous.netProfitVnd),
                      label: compareLabel,
                    }
              }
              sub={
                showAll
                  ? `Đã trừ vốn & BH ròng (${formatVnd(data.metrics.netWarrantyCostVnd)})`
                  : undefined
              }
            />
            <StatCard
              label={showAll ? 'Tổng đơn đã thanh toán' : 'Đơn hàng kỳ này'}
              value={String(showAll ? data.metrics.paidOrders : data.current.paidOrders)}
              icon={ShoppingBag}
              tone="active"
              delta={
                showAll
                  ? undefined
                  : {
                      pct: calcDeltaPct(data.current.paidOrders, data.previous.paidOrders),
                      label: compareLabel,
                    }
              }
              sub={showAll ? `${data.summary.pendingOrders} đơn đang chờ giao` : undefined}
            />
            <StatCard
              label={showAll ? 'Tổng tiền khách nạp' : 'Tiền nạp ví kỳ này'}
              value={formatVnd(showAll ? data.summary.totalWalletHeldVnd : data.current.walletTopupsVnd)}
              icon={Wallet}
              tone="good"
              delta={
                showAll
                  ? undefined
                  : {
                      pct: calcDeltaPct(data.current.walletTopupsVnd, data.previous.walletTopupsVnd),
                      label: compareLabel,
                    }
              }
              sub={showAll ? 'Tổng số dư ví đang giữ' : undefined}
            />
            <StatCard
              label={showAll ? 'Tổng người dùng' : 'Người dùng mới'}
              value={String(showAll ? data.summary.totalUsers : data.current.newUsers)}
              icon={UserPlus}
              tone="active"
              delta={
                showAll
                  ? undefined
                  : {
                      pct: calcDeltaPct(data.current.newUsers, data.previous.newUsers),
                      label: compareLabel,
                    }
              }
              sub={showAll ? `${data.summary.bannedUsers} tài khoản đang khóa` : undefined}
            />
            <StatCard
              label="Ticket đang mở"
              value={String(data.metrics.openTicketsTotal)}
              icon={LifeBuoy}
              tone={data.metrics.openTicketsTotal > 0 ? 'warning' : 'good'}
              sub={`BH: ${data.metrics.openTicketsByCategory.warranty_claim ?? 0} · Giao: ${
                data.metrics.openTicketsByCategory.fulfillment_issue ?? 0
              } · TT: ${data.metrics.openTicketsByCategory.payment_issue ?? 0}`}
            />
          </div>

          <AlertList alerts={data.alerts} />

          <Section title="Doanh thu & lợi nhuận 14 ngày gần nhất">
            <div className={`${ADMIN_CARD_CLASS} mt-3 p-4 sm:p-5`}>
              <DailyRevenueChart days={data.dailySeries} />
            </div>
          </Section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Section
              title="Trạng thái nhà cung cấp & kho"
              action={
                <Link to="/admin/suppliers" className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400">
                  <Truck className="h-3.5 w-3.5" /> Quản lý NCC
                </Link>
              }
            >
              <FactList
                facts={[
                  ['Tổng số NCC đã nạp', `${data.summary.totalSuppliers} (${data.summary.activeSuppliers} đang bật)`],
                  ['NCC đã gắn API key', `${data.summary.configuredSuppliers}/${data.summary.totalSuppliers}`],
                  ['Tổng số dư ví NCC', formatVnd(data.summary.totalSupplierBalanceVnd)],
                  ['NCC dưới ngưỡng số dư', String(data.summary.lowBalanceSuppliers)],
                  ['Sản phẩm đang bán', `${data.summary.activeProducts}/${data.summary.totalProducts}`],
                  ['Sản phẩm tồn kho thấp', String(data.summary.lowStockProducts)],
                  ['Giao dịch NCC cần xem', String(data.summary.uncertainPurchases)],
                ]}
              />
            </Section>

            <Section
              title="Sản phẩm bán chạy"
              action={
                <Link to="/admin/products" className="text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400">
                  Xem tất cả
                </Link>
              }
            >
              {data.topProducts.length === 0 ? (
                <div className={`${ADMIN_CARD_CLASS} mt-3 p-8 text-center text-sm text-zinc-500 dark:text-zinc-400`}>
                  Chưa có dữ liệu bán hàng.
                </div>
              ) : (
                <DataTable
                  minWidth={360}
                  columns={[
                    { label: 'Sản phẩm' },
                    { label: 'Đã bán', numeric: true },
                    { label: 'Doanh thu', numeric: true },
                  ]}
                >
                  {data.topProducts.map((p) => (
                    <tr key={p.productId}>
                      <td className="py-3 pr-4 font-medium">{p.productName}</td>
                      <td className="font-mono-num py-3 pr-4 text-right">{p.unitsSold}</td>
                      <td className="font-mono-num py-3 text-right font-semibold">{formatVnd(p.revenueVnd)}</td>
                    </tr>
                  ))}
                </DataTable>
              )}
            </Section>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Section
              title="Đơn hàng gần nhất"
              action={
                <Link to="/admin/orders" className="text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400">
                  Xem mọi đơn hàng
                </Link>
              }
            >
              {data.recentOrders.length === 0 ? (
                <div className={`${ADMIN_CARD_CLASS} mt-3 p-8 text-center text-sm text-zinc-500 dark:text-zinc-400`}>
                  Chưa có đơn hàng nào.
                </div>
              ) : (
                <DataTable
                  minWidth={480}
                  columns={[
                    { label: 'Mã đơn' },
                    { label: 'Khách' },
                    { label: 'Trạng thái' },
                    { label: 'Tổng tiền', numeric: true },
                  ]}
                >
                  {data.recentOrders.map((o) => (
                    <tr key={o.id}>
                      <td className="py-3 pr-4">
                        <div className="font-mono-num text-xs font-semibold">{o.orderCode}</div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatDateTime(o.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-xs text-zinc-600 dark:text-zinc-300">{o.userUsername}</td>
                      <td className="py-3 pr-4">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                            ORDER_STATUS_STYLES[o.status] ?? ''
                          }`}
                        >
                          {ORDER_STATUS_LABELS[o.status] ?? o.status}
                        </span>
                      </td>
                      <td className="font-mono-num py-3 text-right text-xs font-semibold">
                        {formatVnd(o.totalVnd)}
                      </td>
                    </tr>
                  ))}
                </DataTable>
              )}
            </Section>

            <Section
              title="Ticket chờ xử lý"
              action={
                <Link to="/admin/tickets" className="text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400">
                  Mở hàng chờ
                </Link>
              }
            >
              {data.recentTickets.length === 0 ? (
                <div className={`${ADMIN_CARD_CLASS} mt-3 p-8 text-center text-sm text-zinc-500 dark:text-zinc-400`}>
                  Không có ticket nào đang chờ xử lý.
                </div>
              ) : (
                <DataTable
                  minWidth={460}
                  columns={[
                    { label: 'Mã' },
                    { label: 'Nội dung' },
                    { label: 'Ưu tiên' },
                  ]}
                >
                  {data.recentTickets.map((t) => (
                    <tr key={t.id}>
                      <td className="py-3 pr-4">
                        <div className="font-mono-num text-xs font-semibold">{t.ticketCode}</div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {TICKET_CATEGORY_LABELS[t.category] ?? t.category}
                        </div>
                      </td>
                      <td className="max-w-xs py-3 pr-4">
                        <div className="truncate text-xs font-medium">{t.subject}</div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {t.userUsername ?? 'Hệ thống'} · {formatDateTime(t.createdAt)}
                        </div>
                      </td>
                      <td className="py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            TICKET_PRIORITY_STYLES[t.priority] ?? ''
                          }`}
                        >
                          {TICKET_PRIORITY_LABELS[t.priority] ?? t.priority}
                        </span>
                      </td>
                    </tr>
                  ))}
                </DataTable>
              )}
            </Section>
          </div>
        </>
      )}
    </>
  );
}
