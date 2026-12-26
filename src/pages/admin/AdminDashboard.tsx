import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateTime, formatVnd } from '../../lib/format.ts';
import { Link } from '../../lib/router.tsx';

interface DashboardData {
  metrics: {
    paidOrders: number;
    revenueVnd: number;
    costVnd: number;
    netWarrantyCostVnd: number;
    netProfitVnd: number;
    openTicketsTotal: number;
    openTicketsByCategory: Record<string, number>;
    pausedProducts: number;
    unmatchedBankEvents: number;
  };
  latestReconciliation: {
    severity: string;
    checkedAt: number;
  } | null;
}

export function AdminDashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<DashboardData>('/api/admin/dashboard')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải dashboard'));
  }, []);

  if (error) return <div className="card-surface p-6 text-sm text-[#9B1C1C]">{error}</div>;
  if (!data) return <div className="card-surface h-64 animate-pulse" />;

  const m = data.metrics;
  const kpis = [
    { label: 'Doanh thu đã thu', value: formatVnd(m.revenueVnd), sub: `${m.paidOrders} đơn đã trả` },
    { label: 'Giá vốn thực tế', value: formatVnd(m.costVnd), sub: `Chi phí BH ròng: ${formatVnd(m.netWarrantyCostVnd)}` },
    { label: 'Lợi nhuận ròng', value: formatVnd(m.netProfitVnd), sub: 'Đã trừ vốn & BH ròng' },
    { label: 'Ticket đang mở', value: String(m.openTicketsTotal), sub: `${m.unmatchedBankEvents} biến động chưa khớp` },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-[#0F172A]">Tổng quan vận hành</h1>
        <span className="text-xs text-[#526075]">
          Đối soát ví gần nhất: {data.latestReconciliation ? formatDateTime(data.latestReconciliation.checkedAt) : 'Chưa chạy'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="card-surface p-5 space-y-1">
            <div className="text-xs text-[#526075]">{kpi.label}</div>
            <div className="font-mono-num text-xl font-bold text-[#0F172A]">{kpi.value}</div>
            <div className="text-xs text-[#64748B]">{kpi.sub}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link to="/admin/tickets" className="card-surface p-5 hover:border-[#0B6E4F]">
          <div className="text-sm font-semibold text-[#0F172A]">Ticket cần xử lý</div>
          <p className="mt-1 text-xs text-[#526075]">
            Bảo hành: {m.openTicketsByCategory.warranty_claim ?? 0} · Giao hàng: {m.openTicketsByCategory.fulfillment_issue ?? 0} · Thanh toán: {m.openTicketsByCategory.payment_issue ?? 0}
          </p>
        </Link>
        <Link to="/admin/products" className="card-surface p-5 hover:border-[#0B6E4F]">
          <div className="text-sm font-semibold text-[#0F172A]">Sản phẩm bị tạm dừng</div>
          <p className="mt-1 text-xs text-[#526075]">
            {m.pausedProducts} sản phẩm đang chờ xác nhận giá vốn hoặc nguy cơ bán lỗ.
          </p>
        </Link>
        <Link to="/admin/payments" className="card-surface p-5 hover:border-[#0B6E4F]">
          <div className="text-sm font-semibold text-[#0F172A]">Biến động ngân hàng</div>
          <p className="mt-1 text-xs text-[#526075]">
            {m.unmatchedBankEvents} khoản chưa khớp hoặc chuyển trễ cần gán thủ công.
          </p>
        </Link>
      </div>
    </div>
  );
}
