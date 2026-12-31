import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutActionFooter, CheckoutPanel } from '../src/components/CheckoutPanel.tsx';

const BASE_PRODUCT = {
  name: 'ChatGPT Plus',
  logoUrl: '',
  customerInputRequired: false,
  customerInputLabel: 'Email nâng cấp',
  customerInputPlaceholder: 'ten@gmail.com',
};

const BASE_CALLBACKS = {
  onSelectVariant: vi.fn(),
  onQuantityChange: vi.fn(),
  onCustomerInputChange: vi.fn(),
  onPaymentMethodChange: vi.fn(),
  onCheckout: vi.fn(),
  onGoToLogin: vi.fn(),
  onGoToTopup: vi.fn(),
};

describe('CheckoutPanel and CheckoutActionFooter', () => {
  it('offers top-up CTA and VietQR switch when wallet is selected without enough balance', () => {
    const html = renderToStaticMarkup(
      createElement(CheckoutPanel, {
        ...BASE_CALLBACKS,
        product: BASE_PRODUCT,
        variants: [],
        selectedVariant: null,
        unitPriceVnd: 100_000,
        quantity: 1,
        customerInput: '',
        paymentMethod: 'wallet',
        walletBalanceVnd: 35_000,
        isLoggedIn: true,
        canPurchase: true,
        isActive: true,
        inStock: true,
        submitting: false,
        error: null,
        mode: 'sidebar',
      }),
    );

    expect(html).toContain('Thiếu ');
    expect(html).toContain('65.000₫');
    expect(html).toContain('Nạp thêm 65.000₫ vào ví');
    expect(html).toContain('Hoặc thanh toán ngay bằng VietQR');
    const footerHtml = html.slice(html.indexOf('Tổng thanh toán'));
    expect(footerHtml).not.toContain('disabled=""');
  });

  it('shows instant delivery badge and wallet checkout button when wallet balance is sufficient', () => {
    const html = renderToStaticMarkup(
      createElement(CheckoutPanel, {
        ...BASE_CALLBACKS,
        product: BASE_PRODUCT,
        variants: [],
        selectedVariant: null,
        unitPriceVnd: 100_000,
        quantity: 1,
        customerInput: '',
        paymentMethod: 'wallet',
        walletBalanceVnd: 200_000,
        isLoggedIn: true,
        canPurchase: true,
        isActive: true,
        inStock: true,
        submitting: false,
        error: null,
        mode: 'sidebar',
      }),
    );

    expect(html).toContain('Giao ngay');
    expect(html).toContain('Thanh toán bằng ví · 100.000₫');
  });

  it('renders required customer input field with asterisk when customerInputRequired is true', () => {
    const html = renderToStaticMarkup(
      createElement(CheckoutPanel, {
        ...BASE_CALLBACKS,
        product: { ...BASE_PRODUCT, customerInputRequired: true },
        variants: [],
        selectedVariant: null,
        unitPriceVnd: 100_000,
        quantity: 1,
        customerInput: '',
        paymentMethod: 'bank_qr',
        walletBalanceVnd: 0,
        isLoggedIn: true,
        canPurchase: true,
        isActive: true,
        inStock: true,
        submitting: false,
        error: null,
        mode: 'sidebar',
      }),
    );

    expect(html).toContain('Email nâng cấp');
    expect(html).toContain('text-red-500">*</span>');
    expect(html).toContain('placeholder="ten@gmail.com"');
  });

  it('omits inline footer CTA in sheet mode so CheckoutActionFooter can be pinned in Modal footer', () => {
    const bodyHtml = renderToStaticMarkup(
      createElement(CheckoutPanel, {
        ...BASE_CALLBACKS,
        product: BASE_PRODUCT,
        variants: [],
        selectedVariant: null,
        unitPriceVnd: 120_000,
        quantity: 2,
        customerInput: '',
        paymentMethod: 'bank_qr',
        walletBalanceVnd: 0,
        isLoggedIn: true,
        canPurchase: true,
        isActive: true,
        inStock: true,
        submitting: false,
        error: 'Lỗi tạo đơn',
        mode: 'sheet',
      }),
    );

    expect(bodyHtml).toContain('role="alert"');
    expect(bodyHtml).toContain('Lỗi tạo đơn');
    expect(bodyHtml).not.toContain('Tổng thanh toán');
    expect(bodyHtml).not.toContain('Tạo mã VietQR ·');

    const footerHtml = renderToStaticMarkup(
      createElement(CheckoutActionFooter, {
        totalVnd: 240_000,
        canPurchase: true,
        isActive: true,
        inStock: true,
        isLoggedIn: true,
        paymentMethod: 'bank_qr',
        walletEnough: false,
        recommendedTopupVnd: 240_000,
        submitting: false,
        onCheckout: vi.fn(),
        onGoToLogin: vi.fn(),
        onGoToTopup: vi.fn(),
        onSwitchToBankQr: vi.fn(),
      }),
    );

    expect(footerHtml).toContain('Tổng thanh toán');
    expect(footerHtml).toContain('240.000₫');
    expect(footerHtml).toContain('Tạo mã VietQR · 240.000₫');
  });
});
