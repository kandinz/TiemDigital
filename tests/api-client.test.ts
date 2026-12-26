import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../src/lib/api.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('Frontend apiRequest client', () => {
  it('throws a clear error when HTTP 200 returns HTML fallback instead of JSON', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    ) as typeof fetch;

    await expect(apiRequest('/api/catalog/products')).rejects.toThrow(
      /Máy chủ API chưa sẵn sàng/i,
    );
  });

  it('parses valid JSON response normally', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, items: [1, 2] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    const res = await apiRequest<{ ok: boolean; items: number[] }>('/api/health');
    expect(res.ok).toBe(true);
    expect(res.items).toEqual([1, 2]);
  });
});
