import { Hono } from 'hono';
import type { AppEnv } from '../types.ts';
import { getSetting } from '../lib/settings.ts';
import {
  getPublicCategoryById,
  getPublicProductBySlug,
  listPublicCategories,
  listPublicProducts,
} from '../services/catalog.ts';
import {
  buildHttpsAdminUrl,
  resolveTelegramBotConfig,
  resolveTelegramBotUsername,
} from '../services/notifications.ts';

export const catalogRoutes = new Hono<AppEnv>();

const LOGO_FILENAME_PATTERN = /^logo_[a-f0-9]+\.(png|jpg|webp|gif|svg)$/i;
const RASTER_LOGO_PATH_PATTERN = /^\/api\/catalog\/media\/logo_[a-f0-9]+\.(png|jpe?g|webp)$/i;
const PREVIEW_BOT_UA_PATTERN =
  /telegrambot|twitterbot|facebookexternalhit|whatsapp|discordbot|slackbot|bot|crawler|spider|preview|curl|wget/i;

/** Escape ký tự HTML đặc biệt khi sinh thẻ meta OpenGraph. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Chuẩn hóa URL ảnh raster công khai (PNG/JPEG/WebP) để Telegram hiển thị ảnh thu nhỏ xem trước. */
function resolvePreviewImageUrl(
  appOrigin: string | undefined,
  requestUrl: string,
  rawLogoUrl: string,
): string | null {
  const trimmed = rawLogoUrl.trim();
  if (!trimmed) {
    return null;
  }
  if (RASTER_LOGO_PATH_PATTERN.test(trimmed)) {
    return buildHttpsAdminUrl(appOrigin, trimmed) ?? new URL(trimmed, requestUrl).toString();
  }
  if (trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      if (/\.(svg|gif)$/i.test(parsed.pathname)) {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }
  return null;
}

catalogRoutes.get('/categories/:id/preview', async (c) => {
  const category = await getPublicCategoryById(c.env.DB, c.req.param('id'));
  if (!category) {
    return c.json({ error: 'Category not found' }, 404);
  }

  const categoryPath = `/?category=${encodeURIComponent(category.slug)}`;
  const categoryWebUrl =
    buildHttpsAdminUrl(c.env.APP_ORIGIN, categoryPath) ??
    new URL(categoryPath, c.req.url).toString();
  const ua = c.req.header('user-agent') ?? '';
  if (!PREVIEW_BOT_UA_PATTERN.test(ua) && /^Mozilla\//i.test(ua)) {
    return c.redirect(categoryWebUrl, 302);
  }

  const imageUrl = resolvePreviewImageUrl(c.env.APP_ORIGIN, c.req.url, category.logoUrl);
  const rawDescription = category.description.trim();
  const description = rawDescription
    ? rawDescription.length > 160
      ? `${rawDescription.slice(0, 159)}…`
      : rawDescription
    : category.productCount > 0
      ? `${category.productCount} sản phẩm đang mở bán tại Tiệm Digital`
      : 'Danh mục sản phẩm tại Tiệm Digital';

  const metaTags = [
    '<meta charset="utf-8">',
    `<title>${escapeHtml(category.name)} — Tiệm Digital</title>`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Tiệm Digital">',
    `<meta property="og:title" content="${escapeHtml(category.name)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    ...(imageUrl ? [`<meta property="og:image" content="${escapeHtml(imageUrl)}">`] : []),
    '<meta name="twitter:card" content="summary">',
  ];

  const html = `<!doctype html><html lang="vi"><head>${metaTags.join('')}</head><body><p><a href="${escapeHtml(categoryWebUrl)}">Mở danh mục ${escapeHtml(category.name)} trên Tiệm Digital</a></p></body></html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'",
    },
  });
});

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

const TELEGRAM_BOT_USERNAME_PATTERN = /^[A-Za-z0-9_]{3,64}$/;

catalogRoutes.get('/support', async (c) => {
  const [zaloUrl, telegramUrl, messengerUrl, botConfig] = await Promise.all([
    getSetting<string>(c.env.DB, 'support.zalo_url', ''),
    getSetting<string>(c.env.DB, 'support.telegram_url', ''),
    getSetting<string>(c.env.DB, 'support.messenger_url', ''),
    resolveTelegramBotConfig(c.env),
  ]);

  let botUsername = '';
  if (botConfig?.shopEnabled) {
    const rawUsername =
      botConfig.botUsername ||
      (await resolveTelegramBotUsername(c.env, botConfig.botToken).catch(() => ''));
    const normalized = rawUsername.trim().replace(/^@+/, '');
    if (TELEGRAM_BOT_USERNAME_PATTERN.test(normalized)) {
      botUsername = normalized;
    }
  }

  return c.json({
    support: {
      zaloUrl,
      telegramUrl,
      messengerUrl,
    },
    telegramBot: {
      username: botUsername,
      url: botUsername ? `https://t.me/${botUsername}` : '',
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
