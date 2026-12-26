import type { BankInboxSource, NamABankPublicConfig, NamABankSecretConfig } from '../types.ts';

/**
 * Bản ghi email báo biến động số dư đã được phân tích cú pháp từ Gmail hoặc kênh dự phòng.
 */
export interface ParsedBankEmail {
  source: BankInboxSource;
  externalMessageId: string;
  senderAddress: string;
  authHeaderVerified: boolean;
  accountNumberMasked: string;
  accountName: string;
  amountVnd: number;
  bankTimestampMs: number;
  subject: string;
  rawExcerpt: string;
}

/**
 * Cổng cắm nhà cung cấp đọc mail ngân hàng (sẵn sàng ghép TiemDigitalFlow ở Mốc 2).
 */
export interface PaymentMailProvider {
  readonly id: string;
  fetchRecentMessages(
    publicConfig: NamABankPublicConfig,
    secretConfig: NamABankSecretConfig,
  ): Promise<ParsedBankEmail[]>;
  testConnection(
    secretConfig: NamABankSecretConfig,
  ): Promise<{ ok: boolean; detail: string }>;
}

let activeMailProvider: PaymentMailProvider | null = null;

/**
 * Đăng ký PaymentMailProvider đang hoạt động cho cron đọc mail và kiểm tra kết nối từ trang quản trị.
 */
export function registerPaymentMailProvider(provider: PaymentMailProvider | null): void {
  activeMailProvider = provider;
}

/**
 * Lấy PaymentMailProvider hiện tại; trả về null nếu chưa tích hợp module Gmail (Mốc 2).
 */
export function getPaymentMailProvider(): PaymentMailProvider | null {
  return activeMailProvider;
}
