const DEFAULT_PAYMENT_DURATION_MS = 15 * 60 * 1000;

/** Kiểm tra đường dẫn nội bộ an toàn để tránh điều hướng ra ngoài hoặc lặp lại trang đăng nhập. */
export function isSafeInternalPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/auth') && !path.includes('\\');
}

/** Chọn phương thức thanh toán mặc định: ưu tiên ví nếu đã đăng nhập và đủ số dư. */
export function getDefaultPaymentMethod(params: {
  isLoggedIn: boolean;
  walletBalanceVnd: number;
  totalVnd: number;
}): 'wallet' | 'bank_qr' {
  if (params.isLoggedIn && params.totalVnd > 0 && params.walletBalanceVnd >= params.totalVnd) {
    return 'wallet';
  }
  return 'bank_qr';
}

/** Tính số tiền còn thiếu trong ví so với tổng đơn hàng. */
export function computeWalletShortageVnd(walletBalanceVnd: number, totalVnd: number): number {
  return Math.max(0, Math.ceil(totalVnd - walletBalanceVnd));
}

/** Tính số tiền nạp gợi ý, làm tròn lên bội số 1.000đ và kẹp trong hạn mức nạp. */
export function computeRecommendedTopupVnd(
  shortageVnd: number,
  minTopupVnd: number,
  maxTopupVnd: number,
): number {
  const safeMin = Math.max(0, Math.round(minTopupVnd));
  const safeMax = Math.max(safeMin, Math.round(maxTopupVnd));
  const raw = shortageVnd <= 0 ? safeMin : Math.ceil(shortageVnd / 1_000) * 1_000;
  return Math.min(safeMax, Math.max(safeMin, raw));
}

/** Tính phần trăm thời gian còn lại của phiếu thanh toán VietQR trong khoảng 0..100. */
export function computePaymentProgressPct(
  createdAt: number | undefined,
  expiresAt: number,
  nowMs: number,
  fallbackDurationMs: number = DEFAULT_PAYMENT_DURATION_MS,
): number {
  const remainingMs = Math.max(0, expiresAt - nowMs);
  const totalDuration =
    typeof createdAt === 'number' && Number.isFinite(createdAt) && expiresAt > createdAt
      ? expiresAt - createdAt
      : fallbackDurationMs;
  if (totalDuration <= 0) return 0;
  return Math.min(100, Math.max(0, (remainingMs / totalDuration) * 100));
}

/** Tạo tên file an toàn khi tải ảnh mã VietQR xuống thiết bị. */
export function getVietQrDownloadFilename(intentId: string): string {
  const safe = intentId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `vietqr-${safe || 'payment'}.png`;
}

/** Đọc tham số gợi ý số tiền nạp và đường dẫn quay lại từ URL trang ví. */
export function parseWalletTopupQuery(search: string): {
  amount: number | null;
  returnTo: string | null;
} {
  const params = new URLSearchParams(search);
  const rawAmount = params.get('amount')?.trim() ?? '';
  let amount: number | null = null;
  if (/^\d+$/.test(rawAmount)) {
    const parsed = Number(rawAmount);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      amount = parsed;
    }
  }
  const rawReturnTo = params.get('returnTo')?.trim() ?? '';
  const returnTo = rawReturnTo && isSafeInternalPath(rawReturnTo) ? rawReturnTo : null;
  return { amount, returnTo };
}

/** Tạo đường dẫn điều hướng sang trang nạp ví kèm số tiền gợi ý và đường dẫn quay lại hợp lệ. */
export function buildWalletTopupPath(amountVnd: number, returnTo?: string): string {
  const params = new URLSearchParams();
  if (Number.isFinite(amountVnd) && amountVnd > 0) {
    params.set('amount', String(Math.round(amountVnd)));
  }
  if (returnTo && isSafeInternalPath(returnTo)) {
    params.set('returnTo', returnTo);
  }
  const query = params.toString();
  return query ? `/wallet?${query}` : '/wallet';
}
