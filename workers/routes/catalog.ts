import { Hono } from 'hono';
import type { AppEnv } from '../types.ts';
import { getSetting } from '../lib/settings.ts';
import {
  getPublicProductBySlug,
  listPublicCategories,
  listPublicProducts,
} from '../services/catalog.ts';

export const catalogRoutes = new Hono<AppEnv>();

const LOGO_FILENAME_PATTERN = /^logo_[a-f0-9]+\.(png|jpg|webp|gif|svg)$/i;

catalogRoutes.get('/media/:fileName', async (c) => {
  const fileName = c.req.param('fileName');
  if (!LOGO_FILENAME_PATTERN.test(fileName)) {
    return c.json({ error: 'Media not found' }, 404);
  }
  const stored = await c.env.TICKET_MEDIA.getWithMetadata<{ contentType?: string }>(
    `logos/${fileName}`,
    { type: 'arrayBuffer' },
  );
  if (!stored.value) {
    return c.json({ error: 'Media not found' }, 404);
  }
  const storedContentType = stored.metadata?.contentType || 'application/octet-stream';
  const isSvg =
    fileName.toLowerCase().endsWith('.svg') ||
    storedContentType.toLowerCase().startsWith('image/svg+xml');
  const headers: Record<string, string> = {
    'Content-Type': isSvg ? 'image/svg+xml' : storedContentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  };
  if (isSvg) {
    headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  }
  return new Response(stored.value, {
    status: 200,
    headers,
  });
});

catalogRoutes.get('/support', async (c) => {
  const [zaloUrl, telegramUrl, messengerUrl] = await Promise.all([
    getSetting<string>(c.env.DB, 'support.zalo_url', ''),
    getSetting<string>(c.env.DB, 'support.telegram_url', ''),
    getSetting<string>(c.env.DB, 'support.messenger_url', ''),
  ]);

  return c.json({
    support: {
      zaloUrl,
      telegramUrl,
      messengerUrl,
    },
  });
});

catalogRoutes.get('/categories', async (c) => {
  const categories = await listPublicCategories(c.env.DB);
  return c.json({
    categories: categories.map(({ productCount: _productCount, ...cat }) => cat),
  });
});

catalogRoutes.get('/products', async (c) => {
  const products = await listPublicProducts(c.env.DB, {
    categorySlug: c.req.query('category'),
    q: c.req.query('q'),
  });
  return c.json({ products });
});

catalogRoutes.get('/products/:slug', async (c) => {
  const product = await getPublicProductBySlug(c.env.DB, c.req.param('slug'));
  if (!product) {
    return c.json({ error: 'Product not found' }, 404);
  }
  return c.json({ product });
});
