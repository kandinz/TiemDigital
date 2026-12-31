import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OrderDetailContent, type OrderDetail } from '../src/pages/OrderDetailPage.tsx';

const BASE_NOW_MS = 1_767_000_000_000;

const BASE_ORDER: OrderDetail = {
  id: 'ord_sample',
  orderCode: 'TD-SAMPLE01',
  status: 'delivered',
  paymentMethod: 'bank_qr',
  paymentStatus: 'paid',
  totalVnd: 199_000,
  paidAt: BASE_NOW_MS - 5_000,
  deliveredAt: BASE_NOW_MS - 2_000,
  createdAt: BASE_NOW_MS - 60_000,
  paymentIntent: { id: 'TD-SAMPLE01', status: 'matched', payableVnd: 198_765 },
  items: [
    {
      id: 'oi_sample',
      productName: 'Sample Digital Plan',
      quantity: 1,
      deliveredQuantity: 1,
      unitPriceVnd: 199_000,
      warrantyType: 'days',
      warrantyDuration: 7,
      warrantyTerms: 'Warranty 7 days',
      customerInputValue: null,
      deliveredUnits: [
        {
          id: 'dlv_sample',
          payload: 'buyer@example.com|secret-pass-123',
          status: 'active',
          replacedByItemId: null,
          warrantyType: 'days',
          warrantyExpiresAt: BASE_NOW_MS + 7 * 86_400_000,
          remainingWarrantyDays: 7,
          deliveredAt: BASE_NOW_MS - 2_000,
        },
      ],
    },
  ],
};

function renderOrder(order: OrderDetail): string {
  return renderToStaticMarkup(
    createElement(OrderDetailContent, {
      order,
      error: null,
      copiedId: null,
      onCopy: vi.fn(),
      onOpenClaim: vi.fn(),
    }),
  );
}

describe('OrderDetailContent SSR rendering', () => {
  it('shows delivered payload by default without hide/reveal toggle or mask dots', () => {
    const html = renderOrder(BASE_ORDER);

    expect(html).toContain('buyer@example.com|secret-pass-123');
    expect(html).not.toContain('••••');
    expect(html).not.toContain('>Hiện<');
    expect(html).not.toContain('>Ẩn<');
    expect(html).toContain('Sao chép');
    expect(html).toContain('Báo lỗi');
  });

  it('omits auto-delivery waiting banner and manual check button when order is preparing', () => {
    const html = renderOrder({
      ...BASE_ORDER,
      status: 'preparing',
      deliveredAt: null,
      items: [
        {
          ...BASE_ORDER.items[0],
          deliveredQuantity: 0,
          deliveredUnits: [],
        },
      ],
    });

    expect(html).not.toContain('Đơn hàng đang được hệ thống xuất tự động');
    expect(html).not.toContain('Kiểm tra ngay');
    expect(html).toContain('Đơn đang được xử lý. Nếu là hàng giao tay hoặc gặp sự cố, bạn có thể theo dõi trong mục Ticket.');
  });

  it('shows QR payment action for active pending_payment order and hides it when cancelled', () => {
    const pendingHtml = renderOrder({
      ...BASE_ORDER,
      status: 'pending_payment',
      paymentStatus: 'unpaid',
      paidAt: null,
      deliveredAt: null,
      paymentIntent: {
        id: 'TD-SAMPLE01',
        status: 'pending',
        payableVnd: 198_765,
        expiresAt: BASE_NOW_MS + 10 * 60_000,
      },
      items: [
        {
          ...BASE_ORDER.items[0],
          deliveredQuantity: 0,
          deliveredUnits: [],
        },
      ],
    });

    expect(pendingHtml).toContain('Mở mã QR thanh toán');
    expect(pendingHtml).toContain('Đơn hàng chưa thanh toán');

    const cancelledHtml = renderOrder({
      ...BASE_ORDER,
      status: 'cancelled',
      paymentStatus: 'unpaid',
      paidAt: null,
      deliveredAt: null,
      paymentIntent: {
        id: 'TD-SAMPLE01',
        status: 'expired',
        payableVnd: 198_765,
        expiresAt: BASE_NOW_MS - 1_000,
      },
      items: [
        {
          ...BASE_ORDER.items[0],
          deliveredQuantity: 0,
          deliveredUnits: [],
        },
      ],
    });

    expect(cancelledHtml).toContain('Đã hủy');
    expect(cancelledHtml).toContain('Đơn hàng đã bị hủy do quá thời gian chờ chuyển khoản.');
    expect(cancelledHtml).not.toContain('Mở mã QR thanh toán');
    expect(cancelledHtml).not.toContain('Đơn hàng chưa thanh toán');
    expect(cancelledHtml).not.toContain('Đơn chưa thanh toán. Sau khi chuyển khoản thành công');
  });
});
