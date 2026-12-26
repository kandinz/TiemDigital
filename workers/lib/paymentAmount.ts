export const NAM_A_BANK_BIN = '970428';
export const PAYMENT_INTENT_TTL_MS = 15 * 60 * 1000;
export const PAYMENT_RESERVATION_EXTRA_MS = 60 * 60 * 1000;
export const BANK_TIMESTAMP_TOLERANCE_MS = 2 * 60 * 1000;

export interface AllocatedPaymentAmount {
  originalVnd: number;
  discountVnd: number;
  payableVnd: number;
}

/**
 * Cấp phát số tiền thanh toán lẻ duy nhất dùng chung cho cả đơn hàng và nạp ví.
 * Ưu tiên giảm 1..99đ trước (chứa tối đa 99 mức đang giữ chỗ), sau đó mở rộng lên 100..499đ.
 */
export async function allocateUniquePayableAmount(
  db: D1Database,
  originalVnd: number,
  nowMs: number = Date.now(),
): Promise<AllocatedPaymentAmount> {
  if (!Number.isInteger(originalVnd) || originalVnd <= 500) {
    throw new Error(`Invalid original amount VND for unique allocation: ${originalVnd}`);
  }

  const rows = await db
    .prepare(
      `SELECT payable_vnd
       FROM payment_intents
       WHERE reservation_until > ?1
         AND status IN ('pending', 'expired', 'late_ticketed')
         AND payable_vnd BETWEEN ?2 AND ?3`,
    )
    .bind(nowMs, Math.max(1, originalVnd - 499), originalVnd)
    .all<{ payable_vnd: number }>();

  const used = new Set<number>(rows.results.map((row) => row.payable_vnd));

  for (let discount = 1; discount <= 99; discount += 1) {
    const candidate = originalVnd - discount;
    if (candidate > 0 && !used.has(candidate)) {
      return { originalVnd, discountVnd: discount, payableVnd: candidate };
    }
  }

  for (let discount = 100; discount <= 499; discount += 1) {
    const candidate = originalVnd - discount;
    if (candidate > 0 && !used.has(candidate)) {
      return { originalVnd, discountVnd: discount, payableVnd: candidate };
    }
  }

  throw new Error(
    `No unique payment amount slot available for originalVnd=${originalVnd} at nowMs=${nowMs}`,
  );
}

/**
 * Tạo đường dẫn ảnh VietQR chuẩn cho tài khoản Nam A Bank với số tiền lẻ đã chốt.
 */
export function buildNamABankVietQrUrl(params: {
  bankCode?: string;
  accountNumber: string;
  accountName: string;
  amountVnd: number;
  addInfo: string;
}): string {
  const bankCode = params.bankCode || NAM_A_BANK_BIN;
  const query = new URLSearchParams({
    amount: String(params.amountVnd),
    addInfo: params.addInfo,
    accountName: params.accountName,
  });
  return `https://img.vietqr.io/image/${encodeURIComponent(bankCode)}-${encodeURIComponent(params.accountNumber)}-compact2.png?${query.toString()}`;
}
