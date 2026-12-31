import { Hono } from 'hono';
import type { AppEnv } from '../../types.ts';
import { createId } from '../../lib/ids.ts';
import { validateAndNormalizeSvg } from '../../lib/svg.ts';

export const adminMediaRoutes = new Hono<AppEnv>();

const ALLOWED_LOGO_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const INTERNAL_LOGO_PATH_PATTERN = /^\/api\/catalog\/media\/logo_[a-f0-9]+\.(png|jpg|webp|gif|svg)$/i;

/** Kiểm tra đường dẫn logo hợp lệ (rỗng, đường dẫn media nội bộ hoặc URL http/https). */
export function normalizeLogoUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  if (INTERNAL_LOGO_PATH_PATTERN.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

adminMediaRoutes.post('/upload', async (c) => {
  const formData = await c.req.formData();
  const file = formData.get('file');
  if (!file || typeof file === 'string') {
    return c.json({ error: 'Missing file field' }, 400);
  }

  const uploaded = file as File;
  const rawMime = (uploaded.type || '').split(';')[0].trim().toLowerCase();
  const isSvgFileName = (uploaded.name || '').trim().toLowerCase().endsWith('.svg');
  const contentType =
    rawMime === 'image/svg+xml' ||
    (isSvgFileName &&
      (rawMime === '' ||
        rawMime === 'text/xml' ||
        rawMime === 'application/xml' ||
        rawMime === 'application/octet-stream'))
      ? 'image/svg+xml'
      : rawMime;
  const ext = ALLOWED_LOGO_TYPES[contentType];
  if (!ext) {
    return c.json({ error: 'Only PNG, JPEG, WebP, GIF, or SVG logo images are allowed' }, 400);
  }

  const rawBytes = new Uint8Array(await uploaded.arrayBuffer());
  if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_LOGO_BYTES) {
    return c.json({ error: 'Logo file size must be between 1 byte and 2 MB' }, 400);
  }

  let finalBytes: Uint8Array = rawBytes;
  if (ext === 'svg') {
    const validated = validateAndNormalizeSvg(rawBytes);
    if (!validated.ok) {
      return c.json({ error: validated.error }, 400);
    }
    finalBytes = validated.bytes;
    if (finalBytes.byteLength === 0 || finalBytes.byteLength > MAX_LOGO_BYTES) {
      return c.json({ error: 'Logo file size must be between 1 byte and 2 MB' }, 400);
    }
  }

  const fileName = `${createId('logo')}.${ext}`;
  const storageKey = `logos/${fileName}`;
  const payload = finalBytes.buffer.slice(
    finalBytes.byteOffset,
    finalBytes.byteOffset + finalBytes.byteLength,
  ) as ArrayBuffer;

  await c.env.TICKET_MEDIA.put(storageKey, payload, {
    metadata: { contentType },
  });

  return c.json(
    {
      ok: true,
      url: `/api/catalog/media/${fileName}`,
      contentType,
      sizeBytes: finalBytes.byteLength,
    },
    201,
  );
});
