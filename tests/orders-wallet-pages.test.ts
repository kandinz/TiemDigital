import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OrdersPageContent } from '../src/pages/OrdersPage.tsx';
import { WalletPageContent } from '../src/pages/WalletPage.tsx';

describe('OrdersPageContent and WalletPageContent SSR rendering', () => {
  it('renders orders heading and cancelled status without redundant CTA or subtitle', () => {
    const html = renderToStaticMarkup(
      createElement(OrdersPageContent, {
        loading: false,
        orders: [
          {
            id: 'ord_cancelled',
            orderCode: 'TD-CANCEL01',
            status: 'cancelled',
            paymentMethod: 'bank_qr',
            paymentStatus: 'unpaid',
            totalVnd: 99_000,
            createdAt: 1_767_000_000_000,
          },
        ],
      }),
    );

    expect(html).toContain('Đơn hàng của bạn');
    expect(html).toContain('TD-CANCEL01');
    expect(html).toContain('Đã hủy');
    expect(html).not.toContain('Mua thêm');
    expect(html).not.toContain('Theo dõi trạng thái thanh toán');
  });

  it('renders wallet balance, topup form, and transaction history without redundant instructional text', () => {
    const html = renderToStaticMarkup(
      createElement(WalletPageContent, {
        balanceVnd: 150_000,
        minTopup: 10_000,
        maxTopup: 5_000_000,
        entries: [],
        filterType: '',
        amountInput: '100000',
        submitting: false,
        error: null,
        returnToPath: '/products/chatgpt-plus',
        onReturnToProduct: vi.fn(),
        onAmountChange: vi.fn(),
        onFilterTypeChange: vi.fn(),
        onSubmitTopup: vi.fn(),
      }),
    );

    expect(html).toContain('Số dư khả dụng');
    expect(html).toContain('Nạp tiền qua VietQR');
    expect(html).toContain('Lịch sử giao dịch');
    expect(html).toContain('Quay lại sản phẩm');
    expect(html).not.toContain('Số dư chỉ dùng mua hàng');
    expect(html).not.toContain('Hạn mức mỗi lần nạp');
    expect(html).not.toContain('Khi hệ thống bớt vài chục đồng');
    expect(html).not.toContain('Sau khi nạp ví xong');
    expect(html).not.toContain('(bất biến)');
  });
});
