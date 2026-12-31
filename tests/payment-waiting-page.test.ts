import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { formatVnd } from '../src/lib/format.ts';
import { PaymentWaitingContent, type PaymentIntentView } from '../src/pages/PaymentWaitingPage.tsx';

const BASE_NOW_MS = 1_767_000_000_000;

const BASE_INTENT: PaymentIntentView = {
  id: 'TD-ABCD1234',
  kind: 'order',
  orderId: 'ord_123',
  status: 'pending',
  originalVnd: 100_000,
  discountVnd: 123,
  payableVnd: 99_877,
  bankCode: '970428',
  accountNumber: '0123452867',
  accountName: 'NGUYEN VAN A',
  qrUrl: 'https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=99877',
  expiresAt: BASE_NOW_MS + 10 * 60_000,
  createdAt: BASE_NOW_MS - 5 * 60_000,
};

function renderPage(intent: PaymentIntentView, nowMs = BASE_NOW_MS): string {
  return renderToStaticMarkup(
    createElement(PaymentWaitingContent, {
      intent,
      nowMs,
      copiedKey: null,
      qrLoaded: true,
      qrFailed: false,
      downloadingQr: false,
      checking: false,
      onCopy: vi.fn(),
      onQrLoad: vi.fn(),
      onQrError: vi.fn(),
      onDownloadQr: vi.fn(),
      onManualCheck: vi.fn(),
    }),
  );
}

describe('PaymentWaitingContent SSR rendering', () => {
  it('renders clean qr_only image and removes exact-amount banner and transfer memo block', () => {
    const html = renderPage(BASE_INTENT);

    expect(html).not.toContain('Chuyển <strong>CHÍNH XÁC</strong> số tiền');
    expect(html).not.toContain('Chuyển CHÍNH XÁC');
    expect(html).not.toContain('Sao chép số tiền');
    expect(html).not.toContain('Nội dung chuyển khoản');
    expect(html).toContain('src="https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=99877"');
    expect(html).not.toContain('addInfo');
    expect(html).toContain('Nam A Bank');
    expect(html).toContain('0123452867');
    expect(html).toContain('NGUYEN VAN A');
    expect(html).toContain(formatVnd(99_877));
    expect(html).toContain(`−${formatVnd(123)}`);
    expect(html).toContain('Lưu ảnh QR');
  });

  it('shows wallet top-up title and full credited amount note', () => {
    const html = renderPage({
      ...BASE_INTENT,
      id: 'NAP-5678EFGH',
      kind: 'wallet_topup',
      orderId: null,
      originalVnd: 100_000,
      discountVnd: 200,
      payableVnd: 99_800,
      qrUrl: 'https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=99800',
    });

    expect(html).toContain('Nạp tiền ví VietQR');
    expect(html).toContain('Ví nhận đủ');
    expect(html).toContain(formatVnd(100_000));
    expect(html).not.toContain('Nội dung chuyển khoản');
  });

  it('shows expired notice and hides download button when intent is expired', () => {
    const html = renderPage({ ...BASE_INTENT, status: 'expired' }, BASE_INTENT.expiresAt + 1_000);

    expect(html).toContain('Đã hết hạn');
    expect(html).toContain('Mã QR đã hết hạn · Không chuyển khoản');
    expect(html).not.toContain('Lưu ảnh QR');
  });
});
