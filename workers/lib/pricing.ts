import type { PricingMode, SaleStatus } from '../types.ts';

export const MAX_AUTO_PRICE_VND = 100_000_000;
export const PRICE_ANOMALY_THRESHOLD_RATIO = 0.3;

export interface PriceEvaluationInput {
  pricingMode: PricingMode;
  currentCostVnd: number;
  newCostVnd: number;
  currentPriceVnd: number;
  effectiveMarginPct: number;
}

export interface PriceEvaluationResult {
  nextPriceVnd: number;
  nextCostVnd: number;
  pendingCostVnd: number | null;
  nextSaleStatus: SaleStatus;
  pauseReason: string | null;
  changed: boolean;
}

/**
 * Định dạng số tiền VNĐ nhất quán theo chuẩn dấu chấm phân cách hàng nghìn (ví dụ: 3.119₫).
 */
export function formatVnd(amount: number): string {
  if (!Number.isFinite(amount)) {
    return '0₫';
  }
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}₫`;
}

/**
 * Làm tròn lên bội số 1.000đ cho giá bán tự động.
 */
export function roundUpTo1000(amountVnd: number): number {
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return 0;
  }
  return Math.ceil(amountVnd / 1000) * 1000;
}

/**
 * Tính giá bán mới và kiểm soát rủi ro bán lỗ hoặc giá vốn biến động bất thường quá 30%.
 */
export function evaluatePriceUpdate(input: PriceEvaluationInput): PriceEvaluationResult {
  const { pricingMode, currentCostVnd, newCostVnd, currentPriceVnd, effectiveMarginPct } = input;
  if (!Number.isInteger(newCostVnd) || newCostVnd < 0) {
    throw new Error(`Invalid supplier cost VND: ${newCostVnd}`);
  }

  if (currentCostVnd > 0) {
    const changeRatio = Math.abs(newCostVnd - currentCostVnd) / currentCostVnd;
    if (changeRatio > PRICE_ANOMALY_THRESHOLD_RATIO) {
      const pct = Math.round(changeRatio * 100);
      const direction = newCostVnd >= currentCostVnd ? 'tăng' : 'giảm';
      return {
        nextPriceVnd: currentPriceVnd,
        nextCostVnd: currentCostVnd,
        pendingCostVnd: newCostVnd,
        nextSaleStatus: 'paused_price_anomaly',
        pauseReason: `Giá vốn NCC ${direction} ${pct}% (${formatVnd(currentCostVnd)} → ${formatVnd(newCostVnd)}), chờ admin xác nhận`,
        changed: true,
      };
    }
  }

  if (pricingMode === 'fixed') {
    if (newCostVnd > currentPriceVnd) {
      return {
        nextPriceVnd: currentPriceVnd,
        nextCostVnd: newCostVnd,
        pendingCostVnd: null,
        nextSaleStatus: 'paused_loss_risk',
        pauseReason: `Giá vốn NCC (${formatVnd(newCostVnd)}) vượt giá bán cố định (${formatVnd(currentPriceVnd)})`,
        changed: true,
      };
    }
    return {
      nextPriceVnd: currentPriceVnd,
      nextCostVnd: newCostVnd,
      pendingCostVnd: null,
      nextSaleStatus: 'active',
      pauseReason: null,
      changed: newCostVnd !== currentCostVnd,
    };
  }

  const rawPrice = newCostVnd * (1 + Math.max(0, effectiveMarginPct) / 100);
  const roundedPrice = roundUpTo1000(rawPrice);
  if (roundedPrice > MAX_AUTO_PRICE_VND) {
    return {
      nextPriceVnd: currentPriceVnd,
      nextCostVnd: currentCostVnd,
      pendingCostVnd: newCostVnd,
      nextSaleStatus: 'paused_price_anomaly',
      pauseReason: `Giá bán tự tính (${formatVnd(roundedPrice)}) vượt ngưỡng an toàn (${formatVnd(MAX_AUTO_PRICE_VND)})`,
      changed: true,
    };
  }

  return {
    nextPriceVnd: roundedPrice,
    nextCostVnd: newCostVnd,
    pendingCostVnd: null,
    nextSaleStatus: 'active',
    pauseReason: null,
    changed: roundedPrice !== currentPriceVnd || newCostVnd !== currentCostVnd,
  };
}
