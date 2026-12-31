export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString('vi-VN');
}

export function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}₫`;
}

/** Định dạng giá gốc ngoại tệ (USD/USDT/IDR); trả về null nếu là VND hoặc chưa có dữ liệu. */
export function formatOriginalPrice(
  amount: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount <= 0 || !currency) {
    return null;
  }
  const cur = currency.trim().toUpperCase();
  if (!cur || cur === 'VND' || cur === 'VNĐ') {
    return null;
  }
  if (cur === 'USD' || cur === 'USDT') {
    const formatted = amount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: amount < 100 ? 4 : 2,
    });
    return `$${formatted} ${cur}`;
  }
  return `${Math.round(amount).toLocaleString('en-US')} ${cur}`;
}

/** Định dạng số dư ngoại tệ gốc (USD/USDT/IDR, cho phép bằng 0); trả về null nếu là VND hoặc chưa có dữ liệu. */
export function formatOriginalBalance(
  amount: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount < 0 || !currency) {
    return null;
  }
  const cur = currency.trim().toUpperCase();
  if (!cur || cur === 'VND' || cur === 'VNĐ') {
    return null;
  }
  if (cur === 'USD' || cur === 'USDT') {
    const formatted = amount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: amount < 100 ? 4 : 2,
    });
    return `$${formatted} ${cur}`;
  }
  return `${Math.round(amount).toLocaleString('en-US')} ${cur}`;
}

export function formatCompactVnd(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)}tỷ`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}tr`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return `${Math.round(amount)}₫`;
}

export function formatDateTime(epochMs: number | null | undefined): string {
  if (!epochMs) return '—';
  return new Date(epochMs).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(epochMs: number | null | undefined, nowMs: number = Date.now()): string {
  if (!epochMs) return 'Chưa từng';
  const diffSec = Math.max(0, Math.floor((nowMs - epochMs) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} giờ trước`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} ngày trước`;
  return formatDateTime(epochMs);
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending_payment: 'Chờ thanh toán',
  preparing: 'Đang chuẩn bị',
  partial: 'Giao một phần',
  delivered: 'Đã giao',
  cancelled: 'Đã hủy',
};

export const ORDER_STATUS_STYLES: Record<string, string> = {
  pending_payment:
    'bg-amber-500/10 text-amber-700 border-amber-500/25 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/25',
  preparing:
    'bg-sky-500/10 text-sky-700 border-sky-500/25 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/25',
  partial:
    'bg-orange-500/10 text-orange-700 border-orange-500/25 dark:bg-orange-400/15 dark:text-orange-300 dark:border-orange-400/25',
  delivered:
    'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/25',
  cancelled:
    'bg-red-500/10 text-red-700 border-red-500/25 dark:bg-red-400/15 dark:text-red-300 dark:border-red-400/25',
};

export const FULFILLMENT_LABELS: Record<string, string> = {
  stock: 'Giao ngay',
  supplier: 'Tự động NCC',
  manual: 'Giao tay',
  stock_then_supplier: 'Kho + Tự động',
};

export const WARRANTY_LABELS: Record<string, string> = {
  none: 'Không bảo hành',
  days: 'ngày',
  months: 'tháng',
  lifetime: 'Trọn đời',
};

export function formatWarrantySummary(type: string, duration: number): string {
  if (type === 'none') return 'Không bảo hành';
  if (type === 'lifetime') return 'Bảo hành trọn đời';
  if (type === 'days') return `Bảo hành ${duration} ngày`;
  if (type === 'months') return `Bảo hành ${duration} tháng`;
  return 'Theo chính sách';
}

export const TICKET_CATEGORY_LABELS: Record<string, string> = {
  warranty_claim: 'Bảo hành',
  fulfillment_issue: 'Giao hàng',
  payment_issue: 'Thanh toán',
  general_support: 'Hỗ trợ',
};

export const TICKET_STATUS_LABELS: Record<string, string> = {
  open: 'Đang mở',
  in_progress: 'Đang xử lý',
  resolved: 'Đã giải quyết',
  rejected: 'Từ chối',
};

export const TICKET_STATUS_STYLES: Record<string, string> = {
  open: 'bg-cyan-500/10 text-cyan-700 border-cyan-500/25 dark:bg-cyan-400/15 dark:text-cyan-300 dark:border-cyan-400/25',
  in_progress:
    'bg-amber-500/10 text-amber-700 border-amber-500/25 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/25',
  resolved:
    'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/25',
  rejected:
    'bg-zinc-500/10 text-zinc-700 border-zinc-500/25 dark:bg-zinc-400/15 dark:text-zinc-300 dark:border-zinc-400/25',
};

export const TICKET_PRIORITY_LABELS: Record<string, string> = {
  low: 'Thấp',
  normal: 'Bình thường',
  high: 'Cao',
  urgent: 'Khẩn cấp',
};

export const TICKET_PRIORITY_STYLES: Record<string, string> = {
  low: 'bg-zinc-500/10 text-zinc-600 dark:bg-zinc-500/20 dark:text-zinc-300',
  normal: 'bg-sky-500/10 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
  high: 'bg-amber-500/10 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  urgent: 'bg-red-500/10 text-red-700 dark:bg-red-400/15 dark:text-red-300',
};

export const LEDGER_TYPE_LABELS: Record<string, string> = {
  topup: 'Nạp tiền chuyển khoản',
  topup_promo: 'Khuyến mãi bù lẻ',
  order_debit: 'Thanh toán đơn hàng',
  admin_credit: 'Admin cộng ví',
  admin_debit: 'Admin trừ ví',
};

export const SALE_STATUS_LABELS: Record<string, string> = {
  active: 'Đang bán',
  paused_price_anomaly: 'Tạm dừng (biến động >30%)',
  paused_loss_risk: 'Tạm dừng (nguy cơ lỗ)',
  out_of_stock: 'Hết hàng',
  archived: 'Đã ẩn',
};

export const SALE_STATUS_STYLES: Record<string, string> = {
  active:
    'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/25',
  paused_price_anomaly:
    'bg-amber-500/10 text-amber-700 border-amber-500/25 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/25',
  paused_loss_risk:
    'bg-red-500/10 text-red-700 border-red-500/25 dark:bg-red-400/15 dark:text-red-300 dark:border-red-400/25',
  out_of_stock:
    'bg-zinc-500/10 text-zinc-700 border-zinc-500/25 dark:bg-zinc-400/15 dark:text-zinc-300 dark:border-zinc-400/25',
  archived:
    'bg-zinc-500/10 text-zinc-500 border-zinc-500/20 dark:bg-zinc-500/15 dark:text-zinc-400 dark:border-zinc-500/25',
};

export const STOCK_ITEM_STATUS_LABELS: Record<string, string> = {
  available: 'Còn sẵn',
  reserved: 'Đang giữ chỗ',
  sold: 'Đã bán',
  defective: 'Lỗi',
};

export const SUPPLIER_CAPABILITY_LABELS: Record<string, string> = {
  key_and_lookup: 'Khóa + Tra cứu đơn',
  key_no_lookup: 'Có khóa chống trùng',
  no_key_with_lookup: 'Chỉ tra cứu đơn',
  no_key_no_lookup: 'Không khóa / không tra cứu',
};

export const SUPPLIER_BADGE_DOT_CLASSES: Record<string, string> = {
  indigo: 'bg-indigo-500',
  blue: 'bg-blue-500',
  teal: 'bg-teal-500',
  amber: 'bg-amber-500',
  purple: 'bg-purple-500',
  rose: 'bg-rose-500',
  sky: 'bg-sky-500',
  emerald: 'bg-emerald-500',
  orange: 'bg-orange-500',
  cyan: 'bg-cyan-500',
};

export const PURCHASE_STATUS_LABELS: Record<string, string> = {
  pending_call: 'Chờ gọi API',
  processing: 'Đang xử lý',
  succeeded: 'Thành công',
  partial: 'Giao một phần',
  failed: 'Thất bại',
  uncertain: 'Không rõ kết quả',
  escalated_ticket: 'Đã tạo ticket',
};

export const PURCHASE_STATUS_STYLES: Record<string, string> = {
  pending_call: 'bg-zinc-500/10 text-zinc-700 border-zinc-500/25 dark:bg-zinc-400/15 dark:text-zinc-300',
  processing: 'bg-sky-500/10 text-sky-700 border-sky-500/25 dark:bg-sky-400/15 dark:text-sky-300',
  succeeded: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:bg-emerald-400/15 dark:text-emerald-300',
  partial: 'bg-orange-500/10 text-orange-700 border-orange-500/25 dark:bg-orange-400/15 dark:text-orange-300',
  failed: 'bg-red-500/10 text-red-700 border-red-500/25 dark:bg-red-400/15 dark:text-red-300',
  uncertain: 'bg-amber-500/10 text-amber-700 border-amber-500/25 dark:bg-amber-400/15 dark:text-amber-300',
  escalated_ticket: 'bg-rose-500/10 text-rose-700 border-rose-500/25 dark:bg-rose-400/15 dark:text-rose-300',
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  wallet_reconciliation: 'Đối soát sổ cái ví',
  admin_wallet_credit: 'Cộng ví thủ công',
  admin_wallet_debit: 'Trừ ví thủ công',
  supplier_created: 'Thêm nhà cung cấp',
  supplier_updated: 'Cập nhật nhà cung cấp',
  supplier_deleted: 'Xóa nhà cung cấp',
  suppliers_bulk_imported: 'Nhập hàng loạt NCC',
  product_created: 'Tạo sản phẩm',
  product_updated: 'Sửa sản phẩm',
  product_status_updated: 'Đổi trạng thái sản phẩm',
  product_deleted: 'Xóa sản phẩm',
  product_price_approved: 'Duyệt giá sản phẩm',
  product_auto_paused: 'Tự động tạm dừng SP',
  product_out_of_stock: 'Tự động hết hàng (NCC hết)',
  product_supplier_fallback_active: 'Chuyển sang NCC dự phòng',
  product_supplier_restocked: 'Mở bán lại (NCC có hàng)',
  product_offers_updated: 'Cập nhật nguồn NCC',
  category_created: 'Tạo danh mục',
  category_updated: 'Cập nhật danh mục',
  category_reordered: 'Sắp xếp thứ tự danh mục',
  category_deleted: 'Xóa danh mục',
  stock_imported: 'Nhập kho mã hóa',
  stock_item_updated: 'Sửa item trong kho',
  stock_items_deleted: 'Xóa item trong kho',
  stock_items_status_updated: 'Đổi trạng thái item kho',
  order_manual_delivered: 'Giao tay đơn hàng',
  system_settings_updated: 'Cập nhật cấu hình hệ thống',
  telegram_alert_tested: 'Kiểm tra bot Telegram',
  ticket_resolved: 'Xử lý ticket',
  payment_config_updated: 'Cập nhật cấu hình thanh toán',
};

export function toTelegramUrl(botUrl: string | null | undefined): string | null {
  if (!botUrl) return null;
  const trimmed = botUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('https://t.me/') || trimmed.startsWith('http://t.me/')) {
    return trimmed;
  }
  const username = trimmed.replace(/^@/, '').split('/')[0].split('?')[0].trim();
  return username ? `https://t.me/${encodeURIComponent(username)}` : null;
}

export function slugifyVietnamese(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Kiểm tra đường dẫn logo có phải định dạng SVG để hiển thị trọn vẹn khung hình không bị cắt. */
export function isSvgLogoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /\.svg(?:$|[?#])/i.test(url.trim());
}
