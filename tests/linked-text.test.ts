import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LinkedText, splitTextWithLinks } from '../src/components/LinkedText.tsx';

describe('splitTextWithLinks', () => {
  it('returns a single text segment when there are no URLs', () => {
    expect(splitTextWithLinks('Sản phẩm bảo hành đầy đủ.')).toEqual([
      { type: 'text', value: 'Sản phẩm bảo hành đầy đủ.' },
    ]);
  });

  it('extracts multiple URLs while preserving surrounding text and newlines', () => {
    const input = 'Hướng dẫn: https://example.com/a\nHỗ trợ: http://support.example.com/help?id=12 xong';
    expect(splitTextWithLinks(input)).toEqual([
      { type: 'text', value: 'Hướng dẫn: ' },
      { type: 'link', value: 'https://example.com/a', href: 'https://example.com/a' },
      { type: 'text', value: '\nHỗ trợ: ' },
      {
        type: 'link',
        value: 'http://support.example.com/help?id=12',
        href: 'http://support.example.com/help?id=12',
      },
      { type: 'text', value: ' xong' },
    ]);
  });

  it('strips trailing sentence punctuation outside the URL', () => {
    expect(splitTextWithLinks('Xem (https://example.com/guide).')).toEqual([
      { type: 'text', value: 'Xem (' },
      { type: 'link', value: 'https://example.com/guide', href: 'https://example.com/guide' },
      { type: 'text', value: ').' },
    ]);
  });

  it('keeps balanced parentheses inside the URL', () => {
    const url = 'https://en.wikipedia.org/wiki/Test_(demo)';
    expect(splitTextWithLinks(`Tài liệu ${url}, xem thêm.`)).toEqual([
      { type: 'text', value: 'Tài liệu ' },
      { type: 'link', value: url, href: url },
      { type: 'text', value: ', xem thêm.' },
    ]);
  });

  it('does not linkify unsafe schemes or malformed http URLs', () => {
    const input = 'javascript:alert(1) data:text/html,hi http:// lỗi';
    expect(splitTextWithLinks(input)).toEqual([{ type: 'text', value: input }]);
  });
});

describe('LinkedText SSR rendering', () => {
  it('renders wrapping classes and safe clickable break-all anchor for long URLs', () => {
    const longUrl =
      'https://example.com/huong-dan-su-dung-rat-dai-khong-co-dau-cach/very/long/path?token=abcdef1234567890';
    const html = renderToStaticMarkup(
      createElement(LinkedText, {
        text: `Chi tiết:\n${longUrl}`,
        className: 'text-sm text-zinc-700',
      }),
    );

    expect(html).toContain('min-w-0');
    expect(html).toContain('whitespace-pre-line');
    expect(html).toContain('break-words');
    expect(html).toContain('[overflow-wrap:anywhere]');
    expect(html).toContain(`href="${longUrl}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('break-all');
  });
});
