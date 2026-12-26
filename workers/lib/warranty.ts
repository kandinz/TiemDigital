import type { WarrantyType } from '../types.ts';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Tính mốc thời gian hết hạn bảo hành cho từng tài khoản hoặc key ngay khi giao hàng.
 * Trả về null với loại không bảo hành hoặc bảo hành trọn đời.
 */
export function calculateWarrantyExpiresAt(
  warrantyType: WarrantyType,
  warrantyDuration: number,
  deliveredAtMs: number,
): number | null {
  if (warrantyType === 'none' || warrantyType === 'lifetime' || warrantyDuration <= 0) {
    return null;
  }
  if (warrantyType === 'days') {
    return deliveredAtMs + warrantyDuration * MS_PER_DAY;
  }
  const date = new Date(deliveredAtMs);
  date.setUTCMonth(date.getUTCMonth() + warrantyDuration);
  return date.getTime();
}

/**
 * Tính số ngày bảo hành còn lại để hiển thị trên trang đơn hàng của khách.
 */
export function computeRemainingWarrantyDays(
  warrantyType: WarrantyType,
  warrantyExpiresAt: number | null,
  nowMs: number = Date.now(),
): number | null {
  if (warrantyType === 'none') {
    return 0;
  }
  if (warrantyType === 'lifetime' || warrantyExpiresAt === null) {
    return null;
  }
  const diff = warrantyExpiresAt - nowMs;
  if (diff <= 0) {
    return 0;
  }
  return Math.ceil(diff / MS_PER_DAY);
}

/**
 * Kiểm tra một đơn vị hàng đã giao còn trong thời hạn bảo hành tại thời điểm hiện tại hay không.
 */
export function isWarrantyEligible(
  warrantyType: WarrantyType,
  warrantyExpiresAt: number | null,
  nowMs: number = Date.now(),
): boolean {
  if (warrantyType === 'none') {
    return false;
  }
  if (warrantyType === 'lifetime') {
    return true;
  }
  if (warrantyExpiresAt === null) {
    return false;
  }
  return warrantyExpiresAt > nowMs;
}
