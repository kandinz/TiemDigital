import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Layout } from '../src/components/Layout.tsx';
import { SupportFloatingWidget } from '../src/components/SupportFloatingWidget.tsx';
import { formatVnd } from '../src/lib/format.ts';
import { buildExternalSupportChannels, sanitizeSupportConfig } from '../src/lib/support.ts';
import {
  AccountHub,
  GuestAccountView,
  getUserInitials,
  summarizeAccountActivity,
} from '../src/pages/AccountPage.tsx';

const SAMPLE_SUPPORT = {
  zaloUrl: 'https://zalo.me/0900000000',
  telegramUrl: 'https://t.me/tiemdigital_support',
  messengerUrl: 'https://m.me/tiemdigital',
};

describe('Support helpers', () => {
  it('sanitizes unsafe protocols and builds valid external support channels', () => {
    expect(
      sanitizeSupportConfig({
        zaloUrl: 'javascript:alert(1)',
        telegramUrl: 'data:text/html,bad',
        messengerUrl: 'https://m.me/tiemdigital',
      }),
    ).toEqual({
      zaloUrl: '',
      telegramUrl: '',
      messengerUrl: 'https://m.me/tiemdigital',
    });

    const channels = buildExternalSupportChannels(SAMPLE_SUPPORT);
    expect(channels.map((item) => item.key)).toEqual(['zalo', 'telegram', 'messenger']);
    expect(channels.map((item) => item.href)).toEqual([
      'https://zalo.me/0900000000',
      'https://t.me/tiemdigital_support',
      'https://m.me/tiemdigital',
    ]);
  });
});

describe('AccountPage helpers', () => {
  it('computes Vietnamese initials accurately with fallbacks', () => {
    expect(getUserInitials('Nguyễn Đình Khánh', 'khanh')).toBe('NK');
    expect(getUserInitials('Khanh', 'user')).toBe('KH');
    expect(getUserInitials('đức anh', 'ducanh')).toBe('ĐA');
    expect(getUserInitials('   ', 'alice')).toBe('AL');
    expect(getUserInitials('', '')).toBe('TD');
  });

  it('summarizes active orders and open tickets accurately', () => {
    const summary = summarizeAccountActivity(
      [
        { status: 'pending_payment' },
        { status: 'preparing' },
        { status: 'partial' },
        { status: 'delivered' },
        { status: 'cancelled' },
      ],
      [
        { status: 'open' },
        { status: 'in_progress' },
        { status: 'resolved' },
        { status: 'rejected' },
      ],
    );

    expect(summary).toEqual({
      activeOrders: 3,
      totalOrders: 5,
      openTickets: 2,
      totalTickets: 4,
    });
  });
});

describe('AccountHub and GuestAccountView SSR rendering', () => {
  it('renders customer hub with Telegram connect section and mobile support section', () => {
    const html = renderToStaticMarkup(
      createElement(AccountHub, {
        user: {
          id: 'u1',
          name: 'Nguyễn Đình Khánh',
          username: 'khanh',
          role: 'customer',
          telegramChatId: null,
        },
        walletBalanceVnd: 250_000,
        refreshMe: vi.fn(async () => {}),
        signOut: vi.fn(async () => {}),
        supportConfig: SAMPLE_SUPPORT,
      }),
    );

    expect(html).toContain('NK');
    expect(html).toContain('Nguyễn Đình Khánh');
    expect(html).toContain('@khanh');
    expect(html).toContain(formatVnd(250_000));
    expect(html).toContain('href="/wallet"');
    expect(html).toContain('href="/orders"');
    expect(html).toContain('href="/tickets"');
    expect(html).toContain('href="/api/hub/account"');
    expect(html).toContain('href="/legal/terms"');
    expect(html).toContain('href="/legal/privacy"');
    expect(html).toContain('href="/legal/warranty"');
    expect(html).toContain('Đăng xuất');
    expect(html).not.toContain('href="/admin"');

    expect(html).toContain('Kết nối Telegram');
    expect(html).toContain('Mua hàng &amp; thông báo qua Bot');
    expect(html).toContain('Chưa kết nối');
    expect(html).not.toContain('Giao diện &amp; Hiển thị');
    expect(html).not.toContain('Chọn giao diện hiển thị');

    expect(html).toContain('aria-label="Hỗ trợ"');
    expect(html).toContain('md:hidden');
    expect(html).toContain('Chat qua Zalo');
    expect(html).toContain('Nhắn Telegram');
    expect(html).toContain('Nhắn Messenger');
    expect(html).toContain('Gửi Ticket hỗ trợ');
    expect(html).toContain('href="https://zalo.me/0900000000"');
    expect(html).toContain('href="https://t.me/tiemdigital_support"');
    expect(html).toContain('href="https://m.me/tiemdigital"');

    expect(html).not.toContain('Đồng bộ tài khoản');
    expect(html).not.toContain('Đổi mật khẩu tại Tiệm Digital Hub');
    expect(html).not.toContain('Theo dõi &amp; bảo hành');
    expect(html).not.toContain('Bảo hành &amp; hỗ trợ');
    expect(html).not.toContain('Phản hồi nhanh');
    expect(html).not.toContain('Bảo hành &amp; tra cứu đơn');
  });

  it('renders admin banner without exposing telegram chat id setting', () => {
    const html = renderToStaticMarkup(
      createElement(AccountHub, {
        user: {
          id: 'u2',
          name: 'Quản trị viên',
          username: 'admin',
          role: 'admin',
          telegramChatId: '987654321',
        },
        walletBalanceVnd: 1_500_000,
        refreshMe: vi.fn(async () => {}),
        signOut: vi.fn(async () => {}),
        supportConfig: SAMPLE_SUPPORT,
      }),
    );

    expect(html).toContain('Admin');
    expect(html).toContain('href="/admin"');
    expect(html).not.toContain('Quản lý đơn hàng, kho');
    expect(html).toContain('Kết nối Telegram');
    expect(html).not.toContain('987654321');
  });

  it('renders guest account view with login CTA, mobile support channels, and policies', () => {
    const html = renderToStaticMarkup(
      createElement(GuestAccountView, {
        supportConfig: SAMPLE_SUPPORT,
      }),
    );

    expect(html).toContain('href="/auth"');
    expect(html).toContain('aria-label="Hỗ trợ"');
    expect(html).toContain('md:hidden');
    expect(html).toContain('Chat qua Zalo');
    expect(html).toContain('Nhắn Telegram');
    expect(html).toContain('Nhắn Messenger');
    expect(html).toContain('Đăng nhập gửi Ticket');
    expect(html).not.toContain('Đăng nhập để xem số dư ví');
    expect(html).not.toContain('Phản hồi nhanh');
    expect(html).not.toContain('Bảo hành &amp; tra cứu đơn');
    expect(html).not.toContain('Giao diện &amp; Hiển thị');
    expect(html).not.toContain('Chọn giao diện hiển thị');
    expect(html).toContain('href="/legal/terms"');
    expect(html).toContain('href="/legal/privacy"');
    expect(html).toContain('href="/legal/warranty"');
  });

  it('shows pending Telegram link confirmation banner for guest users with tg_link token', () => {
    const html = renderToStaticMarkup(
      createElement(GuestAccountView, {
        supportConfig: SAMPLE_SUPPORT,
        pendingTelegramLinkToken: 'sample_tg_link_token_123',
      }),
    );

    expect(html).toContain('hoàn tất kết nối Telegram');
    expect(html).toContain('href="/auth"');
  });
});

describe('Layout and SupportFloatingWidget responsive behavior', () => {
  it('omits mobile hamburger menu and points bottom account tab directly to /account', () => {
    const html = renderToStaticMarkup(
      createElement(Layout, null, createElement('div', null, 'Nội dung')),
    );

    expect(html).not.toContain('aria-label="Menu"');
    expect(html).toContain('href="/account"');
    expect(html).toContain('Tài khoản');
  });

  it('hides floating support widget on mobile and shows it from md breakpoint', () => {
    const html = renderToStaticMarkup(createElement(SupportFloatingWidget));

    expect(html).toContain('hidden flex-col items-end gap-2.5 md:flex');
    expect(html).toContain('aria-label="Hỗ trợ trực tuyến"');
  });
});
