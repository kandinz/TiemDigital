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
      return {
        nextPriceVnd: currentPriceVnd,
        nextCostVnd: currentCostVnd,
        pendingCostVnd: newCostVnd,
        nextSaleStatus: 'paused_price_anomaly',
        pauseReason: `Supplier cost changed by ${Math.round(changeRatio * 100)}% (from ${currentCostVnd} to ${newCostVnd} VND), awaiting admin confirmation`,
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
        pauseReason: `Supplier cost (${newCostVnd} VND) exceeded fixed selling price (${currentPriceVnd} VND)`,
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
      pauseReason: `Computed auto price (${roundedPrice} VND) exceeded safety cap (${MAX_AUTO_PRICE_VND} VND)`,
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
