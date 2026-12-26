export function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}₫`;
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
  pending_payment: 'bg-[#FEF4E6] text-[#9A5104] border-[#F6D7A8]',
  preparing: 'bg-[#EEF2FF] text-[#3730A3] border-[#C7D2FE]',
  partial: 'bg-[#FEF4E6] text-[#9A5104] border-[#F6D7A8]',
  delivered: 'bg-[#EAF5F1] text-[#0B6E4F] border-[#B6DFD1]',
  cancelled: 'bg-[#FDEEEE] text-[#9B1C1C] border-[#F7C3C3]',
};

export const FULFILLMENT_LABELS: Record<string, string> = {
  stock: 'Giao ngay',
  supplier: 'Tự động',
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

export const LEDGER_TYPE_LABELS: Record<string, string> = {
  topup: 'Nạp tiền chuyển khoản',
  topup_promo: 'Khuyến mãi bù lẻ',
  order_debit: 'Thanh toán đơn hàng',
  admin_credit: 'Admin cộng ví',
  admin_debit: 'Admin trừ ví',
};

export const SALE_STATUS_LABELS: Record<string, string> = {
  active: 'Đang bán',
  paused_price_anomaly: 'Tạm dừng (giá biến động >30%)',
  paused_loss_risk: 'Tạm dừng (nguy cơ bán lỗ)',
  out_of_stock: 'Hết hàng',
  archived: 'Đã ẩn',
};
