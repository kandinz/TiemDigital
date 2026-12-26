import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Box,
  Layers,
  ShoppingBag,
  LifeBuoy,
  CreditCard,
  Truck,
  Landmark,
} from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../lib/authContext.tsx';
import { Link, useRouter } from '../../lib/router.tsx';

const ADMIN_TABS = [
  { path: '/admin', label: 'Tổng quan', icon: LayoutDashboard },
  { path: '/admin/tickets', label: 'Ticket & Bảo hành', icon: LifeBuoy, showBadge: true },
  { path: '/admin/orders', label: 'Đơn hàng', icon: ShoppingBag },
  { path: '/admin/products', label: 'Sản phẩm', icon: Box },
  { path: '/admin/stock', label: 'Kho hàng', icon: Layers },
  { path: '/admin/payments', label: 'Thanh toán & Mail', icon: CreditCard },
  { path: '/admin/suppliers', label: 'Nhà cung cấp', icon: Truck },
  { path: '/admin/finance', label: 'Tài chính', icon: Landmark },
];

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { path } = useRouter();
  const [openTickets, setOpenTickets] = useState(0);

  useEffect(() => {
    if (!user || user.role !== 'admin') return;
    void apiRequest<{ metrics: { openTicketsTotal: number } }>('/api/admin/dashboard')
      .then((res) => setOpenTickets(res.metrics.openTicketsTotal ?? 0))
      .catch(() => {});
  }, [user, path]);

  if (loading) {
    return <div className="card-surface h-48 animate-pulse" />;
  }
  if (!user || user.role !== 'admin') {
    return (
      <div className="card-surface mx-auto max-w-md p-8 text-center space-y-3">
        <h1 className="text-lg font-bold text-[#0F172A]">Không có quyền truy cập</h1>
        <p className="text-sm text-[#526075]">Khu vực này chỉ dành cho quản trị viên.</p>
        <Link to="/" className="btn-secondary inline-flex px-4 py-2 text-sm">Về cửa hàng</Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[225px_1fr]">
      <aside className="card-surface h-fit p-2 space-y-1">
        {ADMIN_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = tab.path === '/admin' ? path === '/admin' : path.startsWith(tab.path);
          return (
            <Link
              key={tab.path}
              to={tab.path}
              className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#EAF5F1] text-[#0B6E4F]'
                  : 'text-[#526075] hover:bg-[#EFF2F6] hover:text-[#0F172A]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Icon className="h-4 w-4" />
                {tab.label}
              </span>
              {tab.showBadge && openTickets > 0 && (
                <span className="rounded-full bg-[#C81E1E] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-white">
                  {openTickets}
                </span>
              )}
            </Link>
          );
        })}
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
