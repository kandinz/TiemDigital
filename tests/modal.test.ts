import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Modal } from '../src/components/Modal.tsx';

describe('Modal fixed footer layout', () => {
  it('renders footer outside the scrollable body with top border and shrink-0', () => {
    const html = renderToStaticMarkup(
      createElement(
        Modal,
        {
          title: 'Test modal',
          onClose: vi.fn(),
          footer: createElement('button', { type: 'button' }, 'Lưu thay đổi'),
        },
        createElement('p', null, 'Nội dung dài'),
      ),
    );

    const bodyIndex = html.indexOf('overflow-y-auto');
    const contentIndex = html.indexOf('Nội dung dài');
    const footerIndex = html.indexOf('shrink-0 border-t');
    const buttonIndex = html.indexOf('Lưu thay đổi');

    expect(bodyIndex).toBeGreaterThan(-1);
    expect(contentIndex).toBeGreaterThan(bodyIndex);
    expect(footerIndex).toBeGreaterThan(contentIndex);
    expect(buttonIndex).toBeGreaterThan(footerIndex);
    expect(html).toContain('pb-4 sm:pb-5');
    expect(html).not.toContain('pb-[max(1rem,env(safe-area-inset-bottom))]');
    expect(html).not.toContain('<form');
  });

  it('wraps header, scrollable body, and footer in a single form when onSubmit is provided', () => {
    const html = renderToStaticMarkup(
      createElement(
        Modal,
        {
          title: 'Form modal',
          onClose: vi.fn(),
          onSubmit: vi.fn(),
          footer: createElement(
            'div',
            null,
            createElement('button', { type: 'button' }, 'Hủy'),
            createElement('button', { type: 'submit' }, 'Lưu'),
          ),
        },
        createElement('input', { type: 'text', required: true }),
      ),
    );

    const formMatches = html.match(/<form\b/g) ?? [];
    expect(formMatches).toHaveLength(1);

    const formStart = html.indexOf('<form');
    const closeButtonStart = html.indexOf('aria-label="Đóng"');
    const bodyStart = html.indexOf('overflow-y-auto');
    const footerStart = html.indexOf('shrink-0 border-t');
    const submitButtonStart = html.indexOf('type="submit"');
    const formEnd = html.indexOf('</form>');

    expect(closeButtonStart).toBeGreaterThan(formStart);
    expect(bodyStart).toBeGreaterThan(closeButtonStart);
    expect(footerStart).toBeGreaterThan(bodyStart);
    expect(submitButtonStart).toBeGreaterThan(footerStart);
    expect(formEnd).toBeGreaterThan(submitButtonStart);

    const closeButtonTag = html.slice(html.lastIndexOf('<button', closeButtonStart), html.indexOf('>', closeButtonStart) + 1);
    expect(closeButtonTag).toContain('type="button"');
  });

  it('omits footer bar and keeps safe-area bottom padding on body when footer is not provided', () => {
    const html = renderToStaticMarkup(
      createElement(Modal, { title: 'Simple modal', onClose: vi.fn() }, createElement('p', null, 'Chỉ xem')),
    );

    expect(html).not.toContain('shrink-0 border-t');
    expect(html).not.toContain('<form');
    expect(html).toContain('pb-[max(1rem,env(safe-area-inset-bottom))]');
  });
});
