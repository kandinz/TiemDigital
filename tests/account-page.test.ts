import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { formatVnd } from '../src/lib/format.ts';
import {
  AccountHub,
  getUserInitials,
  summarizeAccountActivity,
} from '../src/pages/AccountPage.tsx';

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

describe('AccountHub SSR rendering', () => {
  it('renders customer hub without admin entry or telegram chat id', () => {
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
      }),
    );

    expect(html).toContain('NK');
    expect(html).toContain('Nguyễn Đình Khánh');
    expect(html).toContain('@khanh');
    expect(html).toContain(formatVnd(250_000));
    expect(html).toContain('href="/wallet"');
    expect(html).toContain('href="/orders"');
    expect(html).toContain('href="/tickets"');
    expect(html).toContain('Chưa bật');
    expect(html).toContain('href="/api/hub/account"');
    expect(html).toContain('href="/legal/terms"');
    expect(html).toContain('href="/legal/privacy"');
    expect(html).toContain('href="/legal/warranty"');
    expect(html).toContain('Đăng xuất');
    expect(html).not.toContain('href="/admin"');
  });

  it('renders admin banner and telegram chat id when configured', () => {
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
      }),
    );

    expect(html).toContain('Admin');
    expect(html).toContain('href="/admin"');
    expect(html).toContain('Đã bật');
    expect(html).toContain('987654321');
  });
});
