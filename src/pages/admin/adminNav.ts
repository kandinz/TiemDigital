import {
  Activity,
  Box,
  CreditCard,
  FolderTree,
  Landmark,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  ScrollText,
  Settings,
  ShoppingBag,
  Truck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { formatNumber } from '../../lib/format.ts';
import type { AdminAlertItem, Tone } from './adminParts.tsx';

export interface AdminNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  keywords: string;
}

export interface AdminNavGroup {
  label?: string;
  items: ReadonlyArray<AdminNavItem>;
}

export interface FlattenedAdminNavItem extends AdminNavItem {
  group: string;
}

export interface AdminBadgeSnapshot {
  alerts: AdminAlertItem[];
  openTicketsTotal: number;
  pausedProducts: number;
  lowStockProducts: number;
  totalSuppliers: number;
  activeSuppliers: number;
  lowBalanceSuppliers: number;
  pendingOrders: number;
  uncertainPurchases: number;
}

export interface NavBadge {
  text?: string;
  hint: string;
  tone: Tone;
}

export const ADMIN_NAV_GROUPS: ReadonlyArray<AdminNavGroup> = [
  {
    items: [
      {
        to: '/admin',
        label: 'Tổng quan',
        icon: LayoutDashboard,
        keywords: 'dashboard overview home canh bao doanh thu',
      },
    ],
  },
  {
    label: 'Kinh doanh',
    items: [
      {
        to: '/admin/orders',
        label: 'Đơn hàng',
        icon: ShoppingBag,
        keywords: 'orders don hang giao tay loi nhuan',
      },
      {
        to: '/admin/products',
        label: 'Sản phẩm',
        icon: Box,
        keywords: 'products san pham danh muc gia ban margin offer',
      },
      {
        to: '/admin/categories',
        label: 'Danh mục',
        icon: FolderTree,
        keywords: 'categories danh muc uu tien vi tri sap xep thu tu',
      },
      {
        to: '/admin/stock',
        label: 'Kho hàng',
        icon: Layers,
        keywords: 'stock kho tai khoan key nhap kho aes',
      },
    ],
  },
  {
    label: 'Nhà cung cấp',
    items: [
      {
        to: '/admin/suppliers',
        label: 'Nhà cung cấp',
        icon: Truck,
        keywords: 'suppliers ncc adapter gumtool api key so du',
      },
      {
        to: '/admin/supplier-purchases',
        label: 'Nhật ký mua NCC',
        icon: Activity,
        keywords: 'purchases nhat ky mua ncc uncertain loi timeout',
      },
    ],
  },
  {
    label: 'Tài chính & Khách',
    items: [
      {
        to: '/admin/users',
        label: 'Người dùng',
        icon: Users,
        keywords: 'users khach hang thanh vien hub khoa',
      },
      {
        to: '/admin/payments',
        label: 'Thanh toán',
        icon: CreditCard,
        keywords: 'payments ngan hang hub vietqr bank inbox',
      },
      {
        to: '/admin/finance',
        label: 'Sổ cái & Ví',
        icon: Landmark,
        keywords: 'finance ledger so cai vi doi soat cong tru tien',
      },
    ],
  },
  {
    label: 'Hỗ trợ & Hệ thống',
    items: [
      {
        to: '/admin/tickets',
        label: 'Ticket & Bảo hành',
        icon: LifeBuoy,
        keywords: 'tickets bao hanh khieu nai ho tro',
      },
      {
        to: '/admin/audit',
        label: 'Nhật ký hệ thống',
        icon: ScrollText,
        keywords: 'audit log lich su thao tac kiem toan',
      },
      {
        to: '/admin/settings',
        label: 'Cài đặt',
        icon: Settings,
        keywords: 'settings cau hinh ty gia usd idr margin nap vi',
      },
    ],
  },
];

export const ADMIN_NAV_ITEMS: ReadonlyArray<FlattenedAdminNavItem> = ADMIN_NAV_GROUPS.flatMap(
  (group) => group.items.map((item) => ({ ...item, group: group.label ?? 'Chính' })),
);

export const MOBILE_PRIMARY_TABS: ReadonlyArray<{ to: string; label: string; icon: LucideIcon }> = [
  { to: '/admin', label: 'Tổng quan', icon: LayoutDashboard },
  { to: '/admin/orders', label: 'Đơn hàng', icon: ShoppingBag },
  { to: '/admin/tickets', label: 'Ticket', icon: LifeBuoy },
  { to: '/admin/suppliers', label: 'NCC', icon: Truck },
];

const PRIMARY_TAB_PATHS = new Set(MOBILE_PRIMARY_TABS.map((item) => item.to));

/** Tính toán nhãn số lượng và màu cảnh báo trên từng mục điều hướng quản trị. */
export function describeAdminBadges(
  snapshot: AdminBadgeSnapshot,
): Record<string, NavBadge | undefined> {
  return {
    '/admin':
      snapshot.alerts.length > 0
        ? {
            text: String(snapshot.alerts.length),
            hint: `${snapshot.alerts.length} cảnh báo cần xem`,
            tone: snapshot.alerts.some((a) => a.level === 'critical') ? 'critical' : 'warning',
          }
        : undefined,
    '/admin/orders':
      snapshot.pendingOrders > 0
        ? {
            text: formatNumber(snapshot.pendingOrders),
            hint: `${snapshot.pendingOrders} đơn đang chờ giao`,
            tone: 'active',
          }
        : undefined,
    '/admin/products':
      snapshot.pausedProducts > 0
        ? {
            text: formatNumber(snapshot.pausedProducts),
            hint: `${snapshot.pausedProducts} sản phẩm đang tạm dừng`,
            tone: 'warning',
          }
        : undefined,
    '/admin/stock':
      snapshot.lowStockProducts > 0
        ? {
            text: formatNumber(snapshot.lowStockProducts),
            hint: `${snapshot.lowStockProducts} sản phẩm sắp hết kho`,
            tone: 'warning',
          }
        : undefined,
    '/admin/suppliers':
      snapshot.lowBalanceSuppliers > 0
        ? {
            text: String(snapshot.lowBalanceSuppliers),
            hint: `${snapshot.lowBalanceSuppliers} NCC sắp hết số dư`,
            tone: 'warning',
          }
        : snapshot.totalSuppliers > 0
          ? {
              text: `${snapshot.activeSuppliers}/${snapshot.totalSuppliers}`,
              hint: `${snapshot.activeSuppliers} trên ${snapshot.totalSuppliers} NCC đang bật`,
              tone: 'good',
            }
          : undefined,
    '/admin/supplier-purchases':
      snapshot.uncertainPurchases > 0
        ? {
            text: String(snapshot.uncertainPurchases),
            hint: `${snapshot.uncertainPurchases} lần mua NCC cần kiểm tra`,
            tone: 'critical',
          }
        : undefined,
    '/admin/tickets':
      snapshot.openTicketsTotal > 0
        ? {
            text: formatNumber(snapshot.openTicketsTotal),
            hint: `${snapshot.openTicketsTotal} ticket đang mở`,
            tone: 'critical',
          }
        : undefined,
  };
}

/** Xác định mức cảnh báo cao nhất nằm trong ngăn kéo Menu trên di động. */
export function hasSecondaryBadge(badges: Record<string, NavBadge | undefined>): Tone | null {
  let hasWarning = false;
  for (const [path, badge] of Object.entries(badges)) {
    if (!badge || PRIMARY_TAB_PATHS.has(path)) continue;
    if (badge.tone === 'critical') return 'critical';
    if (badge.tone === 'warning') hasWarning = true;
  }
  return hasWarning ? 'warning' : null;
}

/** Trả về tiêu đề ngắn gọn cho thanh đỉnh mobile dựa trên đường dẫn hiện tại. */
export function resolveAdminRouteTitle(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, '') || '/admin';
  const matched = ADMIN_NAV_ITEMS.find((item) =>
    item.to === '/admin' ? normalized === '/admin' : normalized === item.to || normalized.startsWith(`${item.to}/`),
  );
  return matched?.label ?? 'Quản trị';
}
