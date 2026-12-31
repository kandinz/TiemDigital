import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  downloadBlobAsFile,
  downloadVietQrPng,
  fetchVietQrImageBlob,
  rasterizeImageBlobToPng,
  resolveDirectVietQrUrl,
} from '../src/lib/qrDownload.ts';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const SAMPLE_SVG = '<svg viewBox="0 0 490 490"><rect width="490" height="490" fill="#fff"/></svg>';
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface CanvasMockOptions {
  toBlobResult?: Blob | null;
  naturalWidth?: number;
  naturalHeight?: number;
}

/** Giả lập DOM Image/Canvas/Anchor/URL tối thiểu để kiểm thử xuất PNG và kích hoạt tải về trong môi trường Node. */
function installDomMocks(options: CanvasMockOptions = {}) {
  const fillStyles: string[] = [];
  const fillRectCalls: Array<[number, number, number, number]> = [];
  const drawImageCalls: Array<[unknown, number, number, number, number]> = [];
  const createdCanvases: Array<{ width: number; height: number }> = [];
  const clickedLinks: Array<{
    href: string;
    download: string;
    target: string;
    rel: string;
    style: { display: string };
  }> = [];
  const appendedNodes: unknown[] = [];
  const removedNodes: unknown[] = [];
  const createdObjectUrls: Array<{ url: string; blob: Blob }> = [];
  const revokedObjectUrls: string[] = [];
  const loadedImageSources: string[] = [];
  const windowOpen = vi.fn();

  const ctx = {
    set fillStyle(value: string) {
      fillStyles.push(value);
    },
    get fillStyle() {
      return fillStyles[fillStyles.length - 1] ?? '';
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      fillRectCalls.push([x, y, w, h]);
    },
    drawImage: (img: unknown, x: number, y: number, w: number, h: number) => {
      drawImageCalls.push([img, x, y, w, h]);
    },
  };

  class MockImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = options.naturalWidth ?? 490;
    naturalHeight = options.naturalHeight ?? 490;
    width = options.naturalWidth ?? 490;
    height = options.naturalHeight ?? 490;
    private currentSrc = '';

    set src(value: string) {
      this.currentSrc = value;
      loadedImageSources.push(value);
      queueMicrotask(() => this.onload?.());
    }

    get src() {
      return this.currentSrc;
    }

    decode() {
      return Promise.resolve();
    }
  }

  const fakeDocument = {
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toBlob: (cb: (result: Blob | null) => void) => {
            if ('toBlobResult' in options) {
              cb(options.toBlobResult ?? null);
              return;
            }
            cb(new Blob([PNG_BYTES], { type: 'image/png' }));
          },
          toDataURL: () => `data:image/png;base64,${PNG_BASE64}`,
        };
        createdCanvases.push(canvas);
        return canvas;
      }
      if (tag === 'a') {
        const anchor = {
          href: '',
          download: '',
          target: '',
          rel: '',
          style: { display: '' },
          click: () => {
            clickedLinks.push({
              href: anchor.href,
              download: anchor.download,
              target: anchor.target,
              rel: anchor.rel,
              style: { display: anchor.style.display },
            });
          },
        };
        return anchor;
      }
      throw new Error(`Unexpected element tag: ${tag}`);
    },
    body: {
      appendChild: (node: unknown) => appendedNodes.push(node),
      removeChild: (node: unknown) => removedNodes.push(node),
    },
  };

  vi.stubGlobal('Image', MockImage);
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('window', {
    open: windowOpen,
    setTimeout: globalThis.setTimeout.bind(globalThis),
  });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((obj: Blob | MediaSource) => {
    const url = `blob:mock/${createdObjectUrls.length + 1}`;
    createdObjectUrls.push({ url, blob: obj as Blob });
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revokedObjectUrls.push(url);
  });

  return {
    fillStyles,
    fillRectCalls,
    drawImageCalls,
    createdCanvases,
    clickedLinks,
    appendedNodes,
    removedNodes,
    createdObjectUrls,
    revokedObjectUrls,
    loadedImageSources,
    windowOpen,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('qrDownload', () => {
  it('normalizes img.vietqr.io raster extensions to svg while preserving query params', () => {
    expect(
      resolveDirectVietQrUrl('https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=99877'),
    ).toBe('https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=99877');
    expect(
      resolveDirectVietQrUrl('https://img.vietqr.io/image/970428-0123452867-qr_only.JPG?amount=50000'),
    ).toBe('https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=50000');
    expect(
      resolveDirectVietQrUrl('https://img.vietqr.io/image/970428-0123452867-qr_only.jpeg?amount=50000'),
    ).toBe('https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=50000');
    expect(
      resolveDirectVietQrUrl('https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=50000'),
    ).toBe('https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=50000');
    expect(resolveDirectVietQrUrl('https://other.example/qr.png?amount=10000')).toBe(
      'https://other.example/qr.png?amount=10000',
    );
  });

  it('fetches normalized direct svg URL first without hitting proxy', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(SAMPLE_SVG, {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' },
      }),
    );

    const blob = await fetchVietQrImageBlob({
      intentId: 'TD-ABCD1234',
      qrUrl: 'https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=99877',
      fetchFn,
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledWith(
      'https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=99877',
      undefined,
    );
    expect(blob.type).toBe('image/svg+xml');
    expect(await blob.text()).toBe(SAMPLE_SVG);
  });

  it('falls back to same-origin proxy with credentials on CORS error, HTTP 500, or HTML response', async () => {
    const scenarios: Array<() => Promise<Response>> = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => Promise.resolve(new Response('fail', { status: 500 })),
      () =>
        Promise.resolve(
          new Response('<!doctype html><html>error</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          }),
        ),
    ];

    for (const firstResult of scenarios) {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(firstResult)
        .mockResolvedValueOnce(
          new Response(SAMPLE_SVG, {
            status: 200,
            headers: { 'Content-Type': 'image/svg+xml' },
          }),
        );

      const blob = await fetchVietQrImageBlob({
        intentId: 'TD-ABCD1234',
        qrUrl: 'https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=99877',
        fetchFn,
      });

      expect(fetchFn).toHaveBeenCalledTimes(2);
      expect(fetchFn).toHaveBeenNthCalledWith(2, '/api/payments/intents/TD-ABCD1234/qr', {
        credentials: 'include',
      });
      expect(blob.type).toBe('image/svg+xml');
    }
  });

  it('throws when both direct URL and proxy fail', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('CORS blocked'))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));

    await expect(
      fetchVietQrImageBlob({
        intentId: 'TD-ABCD1234',
        qrUrl: 'https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=99877',
        fetchFn,
      }),
    ).rejects.toThrow('HTTP 502');
  });

  it('passes real PNG bytes through without touching canvas', async () => {
    const mocks = installDomMocks();
    const input = new Blob([PNG_BYTES], { type: 'application/octet-stream' });

    const result = await rasterizeImageBlobToPng(input);

    expect(result.type).toBe('image/png');
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(PNG_BYTES);
    expect(mocks.createdCanvases).toHaveLength(0);
  });

  it('rasterizes SVG (including mislabeled image/png) onto white 1024x1024 padded canvas', async () => {
    const mocks = installDomMocks();
    const mislabeledSvg = new Blob([SAMPLE_SVG], { type: 'image/png' });

    const result = await rasterizeImageBlobToPng(mislabeledSvg);

    expect(result.type).toBe('image/png');
    expect(mocks.createdCanvases).toHaveLength(1);
    expect(mocks.createdCanvases[0]?.width).toBe(1024);
    expect(mocks.createdCanvases[0]?.height).toBe(1024);
    expect(mocks.fillStyles).toContain('#ffffff');
    expect(mocks.fillRectCalls).toEqual([[0, 0, 1024, 1024]]);
    expect(mocks.drawImageCalls).toHaveLength(1);
    expect(mocks.drawImageCalls[0]?.slice(1)).toEqual([64, 64, 896, 896]);
    const decodedSvg = decodeURIComponent(mocks.loadedImageSources[0]!.split(',')[1]!);
    expect(decodedSvg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(decodedSvg).toContain('width="896"');
    expect(decodedSvg).toContain('height="896"');
  });

  it('falls back to canvas.toDataURL when canvas.toBlob returns null', async () => {
    installDomMocks({ toBlobResult: null });
    const svgBlob = new Blob([SAMPLE_SVG], { type: 'image/svg+xml' });

    const result = await rasterizeImageBlobToPng(svgBlob);
    const bytes = new Uint8Array(await result.arrayBuffer());

    expect(result.type).toBe('image/png');
    expect(Array.from(bytes.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it('downloads PNG blob via anchor without opening a new tab and revokes object URL after 60s', async () => {
    vi.useFakeTimers();
    const mocks = installDomMocks();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(SAMPLE_SVG, {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml' },
      }),
    );

    await downloadVietQrPng({
      intentId: 'TD-ABCD1234',
      qrUrl: 'https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=99877',
      filename: 'vietqr-TD-ABCD1234.png',
      fetchFn,
    });

    expect(mocks.windowOpen).not.toHaveBeenCalled();
    expect(mocks.clickedLinks).toEqual([
      {
        href: 'blob:mock/1',
        download: 'vietqr-TD-ABCD1234.png',
        target: '',
        rel: 'noopener',
        style: { display: 'none' },
      },
    ]);
    expect(mocks.appendedNodes).toHaveLength(1);
    expect(mocks.removedNodes).toHaveLength(1);
    expect(mocks.revokedObjectUrls).toEqual([]);

    vi.advanceTimersByTime(59_999);
    expect(mocks.revokedObjectUrls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(mocks.revokedObjectUrls).toEqual(['blob:mock/1']);
  });

  it('downloadBlobAsFile triggers download without setting target _blank', () => {
    vi.useFakeTimers();
    const mocks = installDomMocks();
    const blob = new Blob([PNG_BYTES], { type: 'image/png' });

    downloadBlobAsFile(blob, 'qr.png');

    expect(mocks.clickedLinks[0]?.target).toBe('');
    expect(mocks.clickedLinks[0]?.download).toBe('qr.png');
    expect(mocks.windowOpen).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(mocks.revokedObjectUrls).toEqual(['blob:mock/1']);
  });
});
