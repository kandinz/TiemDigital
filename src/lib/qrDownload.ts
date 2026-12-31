const DEFAULT_QR_PNG_SIZE_PX = 1024;
const DEFAULT_QR_PNG_PADDING_PX = 64;
const OBJECT_URL_REVOKE_DELAY_MS = 60_000;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Chuyển đường dẫn ảnh PNG/JPG của img.vietqr.io sang SVG để tránh chuyển hướng 301 thiếu header CORS. */
export function resolveDirectVietQrUrl(qrUrl: string): string {
  try {
    const parsed = new URL(qrUrl);
    if (
      parsed.hostname.toLowerCase() === 'img.vietqr.io' &&
      /\.(png|jpe?g)$/i.test(parsed.pathname)
    ) {
      parsed.pathname = parsed.pathname.replace(/\.(png|jpe?g)$/i, '.svg');
      return parsed.toString();
    }
    return qrUrl;
  } catch {
    return qrUrl;
  }
}

/** Kiểm tra dữ liệu nhị phân có đúng chữ ký file PNG hay không. */
export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_MAGIC.length) return false;
  return PNG_MAGIC.every((byte, index) => bytes[index] === byte);
}

/** Đọc tiền tố UTF-8 đã bỏ BOM và khoảng trắng đầu để nhận diện nội dung văn bản. */
function decodePrefix(bytes: Uint8Array): string {
  const sample = bytes.subarray(0, Math.min(bytes.byteLength, 512));
  return new TextDecoder()
    .decode(sample)
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
}

/** Kiểm tra dữ liệu trả về có phải ảnh SVG dựa trên Content-Type hoặc nội dung thực tế. */
export function isSvgPayload(contentType: string, bytes: Uint8Array): boolean {
  if (contentType.toLowerCase().includes('image/svg+xml')) {
    return true;
  }
  const prefix = decodePrefix(bytes);
  return prefix.startsWith('<svg') || (prefix.startsWith('<?xml') && prefix.includes('<svg'));
}

/** Kiểm tra payload có phải định dạng ảnh hợp lệ để tránh lưu nhầm trang HTML lỗi. */
export function isSupportedImagePayload(contentType: string, bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  if (isPngBytes(bytes) || isSvgPayload(contentType, bytes)) return true;
  const isJpeg =
    bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp =
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;
  if (isJpeg || isWebp) return true;
  const prefix = decodePrefix(bytes);
  if (prefix.startsWith('<!doctype') || prefix.startsWith('<html')) {
    return false;
  }
  return contentType.toLowerCase().startsWith('image/');
}

/** Bổ sung namespace và kích thước mặc định cho thẻ mở SVG để vẽ ổn định lên canvas trên mọi trình duyệt. */
export function normalizeSvgForCanvas(svgText: string, fallbackSizePx: number): string {
  return svgText.replace(/<svg\b([^>]*)>/i, (_fullMatch, attrs: string) => {
    let nextAttrs = attrs;
    if (!/\bxmlns\s*=/i.test(nextAttrs)) {
      nextAttrs += ' xmlns="http://www.w3.org/2000/svg"';
    }
    if (!/\bwidth\s*=/i.test(nextAttrs) || !/\bheight\s*=/i.test(nextAttrs)) {
      if (!/\bwidth\s*=/i.test(nextAttrs)) {
        nextAttrs += ` width="${fallbackSizePx}"`;
      }
      if (!/\bheight\s*=/i.test(nextAttrs)) {
        nextAttrs += ` height="${fallbackSizePx}"`;
      }
    }
    return `<svg${nextAttrs}>`;
  });
}

/** Chuyển chuỗi Data URL base64 của ảnh PNG sang Blob nhị phân để tải xuống. */
function dataUrlToPngBlob(dataUrl: string): Blob {
  const commaIndex = dataUrl.indexOf(',');
  const base64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

/** Tải ảnh mã VietQR từ URL trực tiếp (đã chuẩn hóa SVG) và dự phòng qua proxy cùng nguồn của API. */
export async function fetchVietQrImageBlob(params: {
  intentId: string;
  qrUrl: string;
  fetchFn?: typeof fetch;
}): Promise<Blob> {
  const fetchFn = params.fetchFn ?? fetch;
  const proxyUrl = `/api/payments/intents/${encodeURIComponent(params.intentId)}/qr`;
  const rawCandidates: Array<{ url: string; init?: RequestInit }> = [];
  if (params.qrUrl.trim()) {
    rawCandidates.push({ url: resolveDirectVietQrUrl(params.qrUrl.trim()) });
  }
  rawCandidates.push({ url: proxyUrl, init: { credentials: 'include' } });

  const seenUrls = new Set<string>();
  const candidates = rawCandidates.filter((candidate) => {
    if (seenUrls.has(candidate.url)) return false;
    seenUrls.add(candidate.url);
    return true;
  });

  let lastError: Error | null = null;
  for (const candidate of candidates) {
    try {
      const response = await fetchFn(candidate.url, candidate.init);
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status}`);
        continue;
      }
      const blob = await response.blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const rawType = blob.type || response.headers.get('content-type') || '';
      if (!isSupportedImagePayload(rawType, bytes)) {
        lastError = new Error('Invalid VietQR image payload');
        continue;
      }
      const resolvedType = isPngBytes(bytes)
        ? 'image/png'
        : isSvgPayload(rawType, bytes)
          ? 'image/svg+xml'
          : rawType;
      return new Blob([bytes], { type: resolvedType });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw lastError ?? new Error('Failed to fetch VietQR image');
}

/** Kết xuất ảnh QR (SVG hoặc định dạng ảnh khác) sang file PNG nền trắng có lề để app ngân hàng dễ quét. */
export async function rasterizeImageBlobToPng(
  blob: Blob,
  options?: { sizePx?: number; paddingPx?: number },
): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (isPngBytes(bytes)) {
    return blob.type === 'image/png' ? blob : new Blob([bytes], { type: 'image/png' });
  }

  const sizePx = options?.sizePx ?? DEFAULT_QR_PNG_SIZE_PX;
  const paddingPx = options?.paddingPx ?? DEFAULT_QR_PNG_PADDING_PX;
  const innerSize = Math.max(1, sizePx - paddingPx * 2);
  const svg = isSvgPayload(blob.type, bytes);
  let objectUrlToRevoke: string | null = null;

  try {
    let sourceUrl: string;
    if (svg) {
      const svgText = normalizeSvgForCanvas(new TextDecoder().decode(bytes), innerSize);
      sourceUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
    } else {
      objectUrlToRevoke = URL.createObjectURL(blob);
      sourceUrl = objectUrlToRevoke;
    }

    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Failed to decode VietQR image'));
      image.src = sourceUrl;
    });
    if (typeof image.decode === 'function') {
      await image.decode().catch(() => undefined);
    }

    const canvas = document.createElement('canvas');
    canvas.width = sizePx;
    canvas.height = sizePx;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sizePx, sizePx);

    const naturalWidth = image.naturalWidth || image.width || innerSize;
    const naturalHeight = image.naturalHeight || image.height || innerSize;
    const scale = Math.min(innerSize / naturalWidth, innerSize / naturalHeight);
    const drawWidth = naturalWidth * scale;
    const drawHeight = naturalHeight * scale;
    const drawX = paddingPx + (innerSize - drawWidth) / 2;
    const drawY = paddingPx + (innerSize - drawHeight) / 2;
    ctx.drawImage(image, drawX, drawY, drawWidth, drawHeight);

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/png');
    });
    if (pngBlob) {
      return pngBlob;
    }
    return dataUrlToPngBlob(canvas.toDataURL('image/png'));
  } finally {
    if (objectUrlToRevoke) {
      URL.revokeObjectURL(objectUrlToRevoke);
    }
  }
}

/** Kích hoạt tải Blob trực tiếp về thiết bị bằng thẻ liên kết ẩn, không mở tab mới. */
export function downloadBlobAsFile(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), OBJECT_URL_REVOKE_DELAY_MS);
}

/** Tải, chuyển đổi sang PNG thực và lưu mã VietQR về thiết bị khách hàng. */
export async function downloadVietQrPng(params: {
  intentId: string;
  qrUrl: string;
  filename: string;
  fetchFn?: typeof fetch;
}): Promise<void> {
  const imageBlob = await fetchVietQrImageBlob({
    intentId: params.intentId,
    qrUrl: params.qrUrl,
    fetchFn: params.fetchFn,
  });
  const pngBlob = await rasterizeImageBlobToPng(imageBlob);
  downloadBlobAsFile(pngBlob, params.filename);
}
