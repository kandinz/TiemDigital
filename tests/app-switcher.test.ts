import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppSwitcher } from '../src/components/AppSwitcher.tsx';
import { DEFAULT_FLOW_APP_URL, resolveExternalAppUrl } from '../src/lib/externalApps.ts';

describe('resolveExternalAppUrl', () => {
  it('returns default TD Flow URL when input is missing or blank', () => {
    expect(resolveExternalAppUrl(undefined)).toBe(DEFAULT_FLOW_APP_URL);
    expect(resolveExternalAppUrl('')).toBe(DEFAULT_FLOW_APP_URL);
    expect(resolveExternalAppUrl('   ')).toBe(DEFAULT_FLOW_APP_URL);
  });

  it('accepts and normalizes valid http/https URLs', () => {
    expect(resolveExternalAppUrl('  https://flow.example.com  ')).toBe('https://flow.example.com/');
    expect(resolveExternalAppUrl('http://localhost:5174/app')).toBe('http://localhost:5174/app');
  });

  it('rejects unsafe protocols and malformed URLs by falling back to default', () => {
    expect(resolveExternalAppUrl('javascript:alert(1)')).toBe(DEFAULT_FLOW_APP_URL);
    expect(resolveExternalAppUrl('data:text/html,<script>alert(1)</script>')).toBe(DEFAULT_FLOW_APP_URL);
    expect(resolveExternalAppUrl('ftp://example.com')).toBe(DEFAULT_FLOW_APP_URL);
    expect(resolveExternalAppUrl('not a valid url')).toBe(DEFAULT_FLOW_APP_URL);
  });
});

describe('AppSwitcher', () => {
  it('renders closed trigger button with responsive labels by default', () => {
    const html = renderToStaticMarkup(createElement(AppSwitcher));

    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Tạo video AI');
    expect(html).toContain('TD Flow');
    expect(html).not.toContain('role="menu"');
  });

  it('renders ecosystem menu with Tiệm Digital and TD Flow external link when open', () => {
    const html = renderToStaticMarkup(createElement(AppSwitcher, { defaultOpen: true }));

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('role="menu"');
    expect(html).toContain('Tiệm Digital');
    expect(html).toContain('Đang mở');
    expect(html).toContain(`href="${DEFAULT_FLOW_APP_URL}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Tạo video AI');
    expect(html).toContain('TD Flow');
  });

  it('uses custom valid flowUrl and falls back safely for unsafe URLs', () => {
    const customHtml = renderToStaticMarkup(
      createElement(AppSwitcher, { defaultOpen: true, flowUrl: 'https://studio.tiemdigital.vn' }),
    );
    expect(customHtml).toContain('href="https://studio.tiemdigital.vn/"');

    const unsafeHtml = renderToStaticMarkup(
      createElement(AppSwitcher, { defaultOpen: true, flowUrl: 'javascript:alert(1)' }),
    );
    expect(unsafeHtml).toContain(`href="${DEFAULT_FLOW_APP_URL}"`);
    expect(unsafeHtml).not.toContain('javascript:');
  });

  it('renders Telegram bot link when telegramUrl is valid', () => {
    const html = renderToStaticMarkup(
      createElement(AppSwitcher, {
        defaultOpen: true,
        telegramUrl: 'https://t.me/tiemdigital_bot',
      }),
    );

    expect(html).toContain('Cửa hàng Telegram');
    expect(html).toContain('Bot');
    expect(html).toContain('href="https://t.me/tiemdigital_bot"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('omits Telegram bot link when telegramUrl is empty or unsafe', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(AppSwitcher, { defaultOpen: true, telegramUrl: '' }),
    );
    expect(emptyHtml).not.toContain('Cửa hàng Telegram');

    const unsafeHtml = renderToStaticMarkup(
      createElement(AppSwitcher, { defaultOpen: true, telegramUrl: 'javascript:alert(1)' }),
    );
    expect(unsafeHtml).not.toContain('Cửa hàng Telegram');
    expect(unsafeHtml).not.toContain('javascript:');
  });
});
