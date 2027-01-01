import type { Env } from '../types.ts';
import { readHubPayment } from '../lib/hub.ts';
import { createId } from '../lib/ids.ts';
import { formatVnd } from '../lib/pricing.ts';
import { getSetting } from '../lib/settings.ts';
import { renderVietQrPng } from '../lib/vietqrPng.ts';
import {
  getPublicProductById,
  getPublicVariantWithProduct,
  listPublicCategories,
  listPublicProducts,
  normalizeVietnameseSearch,
  type PublicProductDetail,
  type PublicProductSummary,
  type PublicProductVariant,
} from './catalog.ts';
import {
  answerCallbackQuery,
  buildHttpsAdminUrl,
  editMessageCaption,
  editMessageText,
  escapeTelegramHtml,
  formatVietnamTime,
  sanitizeInlineKeyboard,
  sendTelegramMessage,
  sendTelegramPhoto,
  type TelegramInlineButton,
  type TelegramInlineKeyboardMarkup,
} from './notifications.ts';
import {
  createOrder,
  ensurePaidOrderFulfilledAndCheckReadiness,
  toCustomerOrderDetail,
  type OrderRow,
} from './orders.ts';
import {
  createTopupIntent,
  expireOverdueOrderById,
  expireOverdueOrdersForUser,
  expireOverduePaymentIntentById,
  PaymentRefusedError,
  type PaymentIntentRow,
} from './payments.ts';
import { formatDeliveredOrderTelegramHtml } from './telegramBroadcast.ts';
import {
  consumeWebToTelegramToken,
  createTelegramToWebLinkToken,
  formatTelegramDisplayName,
  resolveActiveLinkedUser,
  setSubscriberState,
  toggleSubscriberNotifications,
  unlinkTelegramByChatId,
  upsertTelegramSubscriber,
  type TelegramChatUser,
  type TelegramSubscriberRow,
} from './telegramLink.ts';
import { getWalletBalance, listWalletLedger } from './wallet.ts';

const PAGE_SIZE = 8;
const CATEGORIES_PAGE_SIZE = 80;
const STATE_TTL_MS = 15 * 60 * 1000;
const QUICK_TOPUP_AMOUNTS = [20_000, 50_000, 100_000, 200_000, 500_000];
const INTERNAL_RASTER_LOGO_PATTERN = /^\/api\/catalog\/media\/(logo_[a-f0-9]+\.(png|jpe?g|webp))$/i;
const TELEGRAM_LOGO_MAX_BYTES = 5 * 1024 * 1024;
const TELEGRAM_LOGO_FETCH_TIMEOUT_MS = 4000;
const TELEGRAM_PHOTO_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
const TELEGRAM_PHOTO_EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const FULFILLMENT_LABELS: Record<string, string> = {
  stock: 'Giao tự động (kho riêng)',
  supplier: 'Giao tự động (hệ thống)',
  stock_then_supplier: 'Giao tự động',
  manual: 'Giao tay bởi admin',
};

const ORDER_STATUS_ICONS: Record<string, string> = {
  pending_payment: '⏳',
  preparing: '🔄',
  partial: '📦',
  delivered: '✅',
  cancelled: '❌',
};

const LEDGER_LABELS: Record<string, string> = {
  topup: 'Nạp ví',
  topup_promo: 'Bù tiền lẻ nạp ví',
  order_debit: 'Thanh toán đơn hàng',
  admin_credit: 'Cộng ví thủ công',
  admin_debit: 'Trừ ví thủ công',
};

export interface TelegramMessagePayload {
  message_id?: number;
  text?: string;
  chat?: {
    id?: number | string;
    type?: string;
    username?: string;
    first_name?: string;
    last_name?: string;
  };
  from?: {
    id?: number | string;
    username?: string;
    first_name?: string;
    last_name?: string;
  };
}

export interface TelegramCallbackQueryPayload {
  id?: string;
  data?: string;
  from?: {
    id?: number | string;
    username?: string;
    first_name?: string;
    last_name?: string;
  };
  message?: {
    message_id?: number;
    text?: string;
    photo?: unknown[];
    chat?: {
      id?: number | string;
      type?: string;
      username?: string;
      first_name?: string;
      last_name?: string;
    };
  };
}

interface CheckoutDraft {
  draftId: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  customerInputValue: string | null;
}

interface ReplyTarget {
  botToken: string;
  chatId: string;
  editMessageId?: number;
  canEditText: boolean;
  canEditCaption?: boolean;
}

function extractChatUser(
  chat: TelegramMessagePayload['chat'],
  from: TelegramMessagePayload['from'],
): TelegramChatUser {
  return {
    chatId: String(chat?.id ?? ''),
    username: from?.username ?? chat?.username ?? '',
    firstName: from?.first_name ?? chat?.first_name ?? '',
    lastName: from?.last_name ?? chat?.last_name ?? '',
  };
}

function truncateLabel(value: string, maxLen: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLen - 1))}…`;
}

function formatWarrantyLabel(warrantyType: string, warrantyDuration: number): string {
  if (warrantyType === 'lifetime') return 'Trọn đời';
  if (warrantyType === 'days' && warrantyDuration > 0) return `${warrantyDuration} ngày`;
  if (warrantyType === 'months' && warrantyDuration > 0) return `${warrantyDuration} tháng`;
  return 'Không bảo hành';
}

function getEffectiveMinPrice(product: PublicProductSummary): number {
  if (product.variants.length > 0) {
    return Math.min(...product.variants.map((v) => v.priceVnd));
  }
  return product.priceVnd;
}

function formatShortPrice(product: PublicProductSummary): string {
  if (product.variants.length > 0) {
    const min = Math.min(...product.variants.map((v) => v.priceVnd));
    const max = Math.max(...product.variants.map((v) => v.priceVnd));
    return max > min ? `Từ ${formatVnd(min)}` : formatVnd(min);
  }
  return formatVnd(product.priceVnd);
}

function parseDraft(subscriber: TelegramSubscriberRow | null, nowMs: number): CheckoutDraft | null {
  if (!subscriber || !subscriber.state_json) return null;
  if (subscriber.state_expires_at !== null && subscriber.state_expires_at <= nowMs) return null;
  try {
    const parsed = JSON.parse(subscriber.state_json) as Partial<CheckoutDraft>;
    if (!parsed.productId || !parsed.draftId) return null;
    const qty = Number(parsed.quantity ?? 1);
    return {
      draftId: String(parsed.draftId),
      productId: String(parsed.productId),
      variantId: parsed.variantId ? String(parsed.variantId) : null,
      quantity: Number.isInteger(qty) && qty >= 1 && qty <= 50 ? qty : 1,
      customerInputValue:
        typeof parsed.customerInputValue === 'string' && parsed.customerInputValue.trim()
          ? parsed.customerInputValue.trim()
          : null,
    };
  } catch {
    return null;
  }
}

function getActiveStateKind(subscriber: TelegramSubscriberRow | null, nowMs: number): string | null {
  if (!subscriber?.state_kind) return null;
  if (subscriber.state_expires_at !== null && subscriber.state_expires_at <= nowMs) return null;
  return subscriber.state_kind;
}

function parseVndInput(raw: string): number | null {
  const digits = raw.replace(/[.,\s₫đ]/gi, '').trim();
  if (!/^\d{3,10}$/.test(digits)) {
    return null;
  }
  const amount = Number(digits);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

/**
 * Sửa tin nhắn menu hiện tại nếu là văn bản, hoặc tự gửi tin mới nếu tin gốc là ảnh QR / sửa thất bại.
 */
async function replyOrEditMenu(
  target: ReplyTarget,
  text: string,
  replyMarkup?: TelegramInlineKeyboardMarkup,
): Promise<void> {
  if (target.canEditText && target.editMessageId) {
    const edited = await editMessageText(target.botToken, target.chatId, target.editMessageId, text, {
      parseMode: 'HTML',
      replyMarkup,
    });
    if (edited.ok) {
      return;
    }
  }
  await sendTelegramMessage(target.botToken, target.chatId, text, {
    parseMode: 'HTML',
    replyMarkup,
  });
}

async function sendVietQrPaymentCard(
  env: Env,
  botToken: string,
  chatId: string,
  intent: PaymentIntentRow,
  options: { title: string; orderCode?: string; orderId?: string },
): Promise<void> {
  const payUrl = buildHttpsAdminUrl(env.APP_ORIGIN, `/pay/${encodeURIComponent(intent.id)}`);
  const expiresLabel = formatVietnamTime(intent.expires_at);
  const heading = options.orderCode
    ? `🏦 <b>THANH TOÁN ĐƠN</b> <code>${escapeTelegramHtml(options.orderCode)}</code>`
    : `🏦 <b>${escapeTelegramHtml(options.title)}</b>`;
  const autoNote =
    intent.kind === 'wallet_topup'
      ? '⚠️ Chuyển <b>đúng số tiền</b>, giữ nguyên nội dung — tự động cộng đủ vào ví.'
      : '⚠️ Chuyển <b>đúng số tiền</b>, giữ nguyên nội dung — tự động giao hàng.';

  const lines = [
    heading,
    '',
    '• <b>Ngân hàng:</b> Nam A Bank',
    `• <b>STK:</b> <code>${escapeTelegramHtml(intent.account_number)}</code>`,
    `• <b>Chủ TK:</b> ${escapeTelegramHtml(intent.account_name)}`,
    `• <b>Số tiền:</b> <b>${escapeTelegramHtml(formatVnd(intent.payable_vnd))}</b> (<code>${intent.payable_vnd}</code>)`,
    `• <b>Hết hạn:</b> ${expiresLabel}`,
    '',
    autoNote,
  ];
  const caption = lines.join('\n');

  const rows: TelegramInlineButton[][] = [
    [{ text: '🔄 Kiểm tra thanh toán', callback_data: `tg:chk:${intent.id}` }],
    [
      ...(payUrl ? [{ text: '🌐 Mở trang thanh toán', url: payUrl }] : []),
      ...(options.orderId
        ? [{ text: '📦 Xem đơn hàng', callback_data: `tg:ord:${options.orderId}` }]
        : [{ text: '💳 Xem ví', callback_data: 'tg:wal' }]),
    ],
  ];
  const replyMarkup = sanitizeInlineKeyboard(rows);

  let qrPngBytes: ArrayBuffer | null = null;
  try {
    qrPngBytes = renderVietQrPng({
      bankCode: intent.bank_code,
      accountNumber: intent.account_number,
      payableVnd: intent.payable_vnd,
    });
  } catch (error) {
    console.warn('Failed to render VietQR PNG for Telegram payment card', {
      intentId: intent.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  if (qrPngBytes) {
    const safeId = (options.orderCode ?? intent.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const photoRes = await sendTelegramPhoto(botToken, chatId, qrPngBytes, {
      caption,
      parseMode: 'HTML',
      fileName: `vietqr-${safeId}.png`,
      contentType: 'image/png',
      replyMarkup,
    });
    if (photoRes.ok) {
      return;
    }
    console.warn('Telegram sendPhoto failed for VietQR payment card, falling back to text', {
      intentId: intent.id,
      status: photoRes.status,
      error: photoRes.error,
    });
  }

  await sendTelegramMessage(botToken, chatId, caption, {
    parseMode: 'HTML',
    replyMarkup,
  });
}

async function renderHomeMenu(
  env: Env,
  target: ReplyTarget,
  subscriber: TelegramSubscriberRow,
  nowMs: number,
  prefixNotice?: string,
): Promise<void> {
  const linked = await resolveActiveLinkedUser(env, target.chatId, nowMs);
  const webUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/');
  const notifyEnabled = subscriber.notify_products === 1;

  const lines: string[] = [];
  if (prefixNotice) {
    lines.push(prefixNotice, '');
  }
  lines.push('🛍️ <b>TIỆM DIGITAL — CỬA HÀNG TELEGRAM</b>', '');
  lines.push('Sản phẩm, giá bán, tồn kho và thanh toán đồng bộ trực tiếp với website.');

  if (linked.status === 'active') {
    const balance = await getWalletBalance(env.DB, linked.user.id);
    const label = linked.user.username ? `@${linked.user.username}` : linked.user.name;
    lines.push(
      '',
      `• <b>Tài khoản:</b> ${escapeTelegramHtml(label)} (đã kết nối)`,
      `• <b>Số dư ví:</b> <b>${escapeTelegramHtml(formatVnd(balance))}</b>`,
    );
  } else if (linked.status === 'banned') {
    lines.push('', '⛔ Tài khoản Web đang liên kết đã bị khóa.');
  } else {
    lines.push(
      '',
      '• <b>Tài khoản:</b> Chưa kết nối Web (bạn vẫn xem hàng & nhận thông báo tự do)',
    );
  }
  lines.push(`• <b>Thông báo SP mới / kho:</b> ${notifyEnabled ? '🔔 Đang bật' : '🔕 Đang tắt'}`);

  const rows: TelegramInlineButton[][] = [
    [
      { text: '🛍️ Danh mục', callback_data: 'tg:cats:0' },
      { text: '🔎 Tìm sản phẩm', callback_data: 'tg:search' },
    ],
    [
      { text: '📦 Đơn hàng của tôi', callback_data: 'tg:ords:0' },
      { text: '💳 Ví & Nạp tiền', callback_data: 'tg:wal' },
    ],
    [
      {
        text: linked.status === 'active' ? '👤 Tài khoản' : '🔗 Kết nối Web',
        callback_data: linked.status === 'active' ? 'tg:acc' : 'tg:link',
      },
      { text: '💬 Hỗ trợ', callback_data: 'tg:sup' },
    ],
    ...(webUrl ? [[{ text: '🌐 Mở Website', url: webUrl }]] : []),
  ];

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

/**
 * Tải ảnh logo danh mục dạng PNG/JPEG/WebP từ KV nội bộ hoặc URL HTTPS để gửi kèm Telegram sendPhoto.
 */
async function loadTelegramLogoImage(
  env: Env,
  logoUrl: string,
): Promise<{ bytes: ArrayBuffer; contentType: string; fileName: string } | null> {
  const trimmed = logoUrl.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const internalMatch = INTERNAL_RASTER_LOGO_PATTERN.exec(trimmed);
    if (internalMatch) {
      const fileName = internalMatch[1];
      const ext = internalMatch[2].toLowerCase();
      const stored = await env.TICKET_MEDIA.getWithMetadata<{ contentType?: string }>(
        `logos/${fileName}`,
        { type: 'arrayBuffer' },
      );
      if (!stored.value || stored.value.byteLength === 0 || stored.value.byteLength > TELEGRAM_LOGO_MAX_BYTES) {
        return null;
      }
      const rawMime = (stored.metadata?.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      if (rawMime && !TELEGRAM_PHOTO_EXT_BY_MIME[rawMime]) {
        return null;
      }
      const contentType = TELEGRAM_PHOTO_EXT_BY_MIME[rawMime]
        ? rawMime
        : TELEGRAM_PHOTO_MIME_BY_EXT[ext];
      if (!contentType) {
        return null;
      }
      return { bytes: stored.value, contentType, fileName };
    }

    if (trimmed.startsWith('https://')) {
      const parsed = new URL(trimmed);
      if (/\.(svg|gif)$/i.test(parsed.pathname)) {
        return null;
      }
      const response = await fetch(parsed.toString(), {
        redirect: 'follow',
        signal: AbortSignal.timeout(TELEGRAM_LOGO_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        return null;
      }
      const mime = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      const ext = TELEGRAM_PHOTO_EXT_BY_MIME[mime];
      if (!ext) {
        return null;
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength === 0 || bytes.byteLength > TELEGRAM_LOGO_MAX_BYTES) {
        return null;
      }
      return { bytes, contentType: mime, fileName: `category-logo.${ext}` };
    }
  } catch (error) {
    console.warn('Failed to load category logo for Telegram', {
      logoUrl: trimmed,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return null;
}

async function renderCategories(env: Env, target: ReplyTarget, page: number): Promise<void> {
  const categories = await listPublicCategories(env.DB);
  const totalPages = Math.max(1, Math.ceil(categories.length / CATEGORIES_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = categories.slice(safePage * CATEGORIES_PAGE_SIZE, (safePage + 1) * CATEGORIES_PAGE_SIZE);

  const lines = [
    '🗂️ <b>DANH MỤC SẢN PHẨM</b>',
    '',
    categories.length === 0
      ? 'Hiện chưa có danh mục nào đang mở bán.'
      : totalPages > 1
        ? `Chọn danh mục bên dưới để xem sản phẩm (trang ${safePage + 1}/${totalPages}):`
        : 'Chọn danh mục bên dưới để xem sản phẩm:',
  ];

  const rows: TelegramInlineButton[][] = [];
  for (let i = 0; i < slice.length; i += 2) {
    const row: TelegramInlineButton[] = slice.slice(i, i + 2).map((cat) => ({
      text: `${truncateLabel(cat.name, 22)} (${cat.productCount})`,
      callback_data: `tg:cat:${cat.id}:0`,
    }));
    rows.push(row);
  }
  if (totalPages > 1) {
    const nav: TelegramInlineButton[] = [];
    if (safePage > 0) nav.push({ text: '⬅️ Trước', callback_data: `tg:cats:${safePage - 1}` });
    nav.push({ text: `${safePage + 1}/${totalPages}`, callback_data: 'tg:noop' });
    if (safePage < totalPages - 1) {
      nav.push({ text: 'Sau ➡️', callback_data: `tg:cats:${safePage + 1}` });
    }
    rows.push(nav);
  }
  rows.push([
    { text: '📋 Tất cả sản phẩm', callback_data: 'tg:all:0' },
    { text: '🔎 Tìm kiếm', callback_data: 'tg:search' },
  ]);
  rows.push([{ text: '🏠 Menu chính', callback_data: 'tg:home' }]);

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function renderProductList(
  env: Env,
  target: ReplyTarget,
  options: {
    title: string;
    description?: string;
    logoUrl?: string;
    editCaptionInPlace?: boolean;
    products: PublicProductSummary[];
    page: number;
    pageCallbackPrefix: string;
    backCallback: string;
  },
): Promise<void> {
  const sorted = [...options.products].sort((a, b) => {
    if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
    return getEffectiveMinPrice(a) - getEffectiveMinPrice(b);
  });
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(0, options.page), totalPages - 1);
  const slice = sorted.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const lines = [`🛍️ <b>${escapeTelegramHtml(options.title)}</b>`];
  if (options.description?.trim()) {
    lines.push(escapeTelegramHtml(truncateLabel(options.description, 250)));
  }
  lines.push(
    '',
    sorted.length === 0
      ? 'Chưa có sản phẩm phù hợp.'
      : totalPages > 1
        ? `Tìm thấy <b>${sorted.length}</b> sản phẩm (trang ${safePage + 1}/${totalPages}). Bấm vào sản phẩm để xem chi tiết & mua ngay:`
        : `Tìm thấy <b>${sorted.length}</b> sản phẩm. Bấm vào sản phẩm để xem chi tiết & mua ngay:`,
  );

  const rows: TelegramInlineButton[][] = slice.map((prod) => [
    {
      text: `${prod.inStock ? '🟢' : '🔴'} ${truncateLabel(prod.name, 30)} · ${formatShortPrice(prod)}`,
      callback_data: `tg:p:${prod.id}`,
    },
  ]);

  if (totalPages > 1) {
    const nav: TelegramInlineButton[] = [];
    if (safePage > 0) {
      nav.push({ text: '⬅️ Trước', callback_data: `${options.pageCallbackPrefix}:${safePage - 1}` });
    }
    nav.push({ text: `${safePage + 1}/${totalPages}`, callback_data: 'tg:noop' });
    if (safePage < totalPages - 1) {
      nav.push({ text: 'Sau ➡️', callback_data: `${options.pageCallbackPrefix}:${safePage + 1}` });
    }
    rows.push(nav);
  }
  rows.push([
    { text: '⬅️ Danh mục', callback_data: options.backCallback },
    { text: '🔎 Tìm kiếm', callback_data: 'tg:search' },
  ]);

  const text = lines.join('\n');
  const replyMarkup = sanitizeInlineKeyboard(rows);

  if (options.editCaptionInPlace && target.canEditCaption && target.editMessageId) {
    const edited = await editMessageCaption(
      target.botToken,
      target.chatId,
      target.editMessageId,
      text,
      { parseMode: 'HTML', replyMarkup },
    );
    if (edited.ok) {
      return;
    }
  }

  if (options.logoUrl?.trim()) {
    const logo = await loadTelegramLogoImage(env, options.logoUrl);
    if (logo) {
      const photoRes = await sendTelegramPhoto(target.botToken, target.chatId, logo.bytes, {
        caption: text,
        parseMode: 'HTML',
        fileName: logo.fileName,
        contentType: logo.contentType,
        replyMarkup,
        fallbackToDocument: false,
      });
      if (photoRes.ok) {
        return;
      }
      console.warn('Telegram sendPhoto failed for category logo, falling back to text', {
        logoUrl: options.logoUrl.trim(),
        status: photoRes.status,
        error: photoRes.error,
      });
    }
  }

  await replyOrEditMenu(target, text, replyMarkup);
}

async function renderProductDetail(
  env: Env,
  target: ReplyTarget,
  product: PublicProductDetail,
  selectedVariantId?: string | null,
): Promise<void> {
  const variants = product.variants;
  const selectedVariant: PublicProductVariant | null =
    (selectedVariantId ? variants.find((v) => v.id === selectedVariantId) : null) ??
    variants.find((v) => v.isDefault) ??
    variants[0] ??
    null;

  const displayPrice = selectedVariant ? selectedVariant.priceVnd : product.priceVnd;
  const warrantyType = selectedVariant ? selectedVariant.warrantyType : product.warrantyType;
  const warrantyDuration = selectedVariant
    ? selectedVariant.warrantyDuration
    : product.warrantyDuration;
  const warrantyTerms = (selectedVariant?.warrantyTerms ?? '').trim() || product.warrantyTerms.trim();
  const canBuy = product.saleStatus === 'active' && product.inStock;

  const lines: string[] = [
    `🛍️ <b>${escapeTelegramHtml(product.name)}</b>`,
    '',
    `• <b>Danh mục:</b> ${escapeTelegramHtml(product.categoryName)}`,
    ...(selectedVariant ? [`• <b>Gói đang chọn:</b> ${escapeTelegramHtml(selectedVariant.name)}`] : []),
    `• <b>Giá bán:</b> <b>${escapeTelegramHtml(formatVnd(displayPrice))}</b>`,
    `• <b>Tình trạng:</b> ${canBuy ? '🟢 Còn hàng' : product.saleStatus !== 'active' ? '⏸️ Tạm ngừng bán' : '🔴 Tạm hết hàng'}`,
    `• <b>Giao hàng:</b> ${escapeTelegramHtml(FULFILLMENT_LABELS[product.fulfillmentMode] ?? product.fulfillmentMode)}`,
    `• <b>Bảo hành:</b> ${escapeTelegramHtml(formatWarrantyLabel(warrantyType, warrantyDuration))}`,
  ];

  if (product.customerInputRequired) {
    lines.push(
      `• <b>Cần cung cấp:</b> ${escapeTelegramHtml(product.customerInputLabel || 'Thông tin tài khoản')}`,
    );
  }
  if (warrantyTerms) {
    lines.push(`• <b>Điều khoản BH:</b> ${escapeTelegramHtml(truncateLabel(warrantyTerms, 350))}`);
  }
  if (product.description.trim()) {
    lines.push('', escapeTelegramHtml(truncateLabel(product.description, 1000)));
  }

  const rows: TelegramInlineButton[][] = [];
  if (variants.length > 1) {
    for (let i = 0; i < variants.length; i += 2) {
      rows.push(
        variants.slice(i, i + 2).map((v) => ({
          text: `${v.id === selectedVariant?.id ? '✅ ' : ''}${truncateLabel(v.name, 16)} · ${formatVnd(v.priceVnd)}`,
          callback_data: `tg:v:${v.id}`,
        })),
      );
    }
  }

  if (canBuy) {
    const buyCallback = selectedVariant ? `tg:bv:${selectedVariant.id}` : `tg:buy:${product.id}`;
    const buyLabel = selectedVariant
      ? `🛒 Mua gói "${truncateLabel(selectedVariant.name, 18)}"`
      : `🛒 Mua ngay · ${formatVnd(displayPrice)}`;
    rows.push([{ text: buyLabel, callback_data: buyCallback }]);
  }

  const webUrl = buildHttpsAdminUrl(env.APP_ORIGIN, `/products/${encodeURIComponent(product.slug)}`);
  rows.push([
    { text: '⬅️ Danh mục', callback_data: `tg:cat:${product.categoryId}:0` },
    ...(webUrl ? [{ text: '🌐 Mở trên Web', url: webUrl }] : [{ text: '🏠 Menu', callback_data: 'tg:home' }]),
  ]);

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function renderLinkPrompt(
  env: Env,
  target: ReplyTarget,
  chatUser: TelegramChatUser,
  reasonNote?: string,
  nowMs: number = Date.now(),
): Promise<void> {
  const created = await createTelegramToWebLinkToken(env, chatUser, nowMs);
  const lines = [
    '🔗 <b>KẾT NỐI TÀI KHOẢN WEB ↔ TELEGRAM</b>',
    '',
    ...(reasonNote ? [reasonNote, ''] : []),
    'Tài khoản, số dư ví, lịch sử đơn hàng và thanh toán VietQR dùng chung giữa Web và Telegram.',
    '',
    '<b>Cách 1 (khuyên dùng):</b> Bấm nút bên dưới để đăng nhập/đăng ký và xác nhận kết nối 1 chạm.',
    '<b>Cách 2:</b> Vào mục <b>Tài khoản → Kết nối Telegram</b> trên Web để lấy mã rồi gửi <code>/link MÃ_CỦA_BẠN</code> tại đây.',
  ];
  if (!created.webLinkUrl?.startsWith('https://') && created.webLinkUrl) {
    lines.push('', `Link kết nối: <code>${escapeTelegramHtml(created.webLinkUrl)}</code>`);
  }

  const isHttpsLink = Boolean(created.webLinkUrl?.startsWith('https://'));
  const rows: TelegramInlineButton[][] = [
    ...(isHttpsLink && created.webLinkUrl
      ? [[{ text: '🔗 Kết nối / Đăng ký tài khoản', url: created.webLinkUrl }]]
      : []),
    [
      { text: '🛍️ Tiếp tục xem hàng', callback_data: 'tg:cats:0' },
      { text: '🏠 Menu chính', callback_data: 'tg:home' },
    ],
  ];

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function renderCheckoutConfirm(
  env: Env,
  target: ReplyTarget,
  userId: string,
  draft: CheckoutDraft,
  nowMs: number,
): Promise<void> {
  const product = await getPublicProductById(env.DB, draft.productId);
  if (!product || product.saleStatus !== 'active' || !product.inStock) {
    await setSubscriberState(env.DB, target.chatId, null, nowMs);
    await replyOrEditMenu(
      target,
      '⚠️ Sản phẩm hiện đã tạm ngừng bán hoặc hết hàng.',
      sanitizeInlineKeyboard([[{ text: '🛍️ Xem sản phẩm khác', callback_data: 'tg:cats:0' }]]),
    );
    return;
  }

  const variant =
    (draft.variantId ? product.variants.find((v) => v.id === draft.variantId) : null) ??
    product.variants.find((v) => v.isDefault) ??
    product.variants[0] ??
    null;
  const unitPrice = variant ? variant.priceVnd : product.priceVnd;
  const totalVnd = unitPrice * draft.quantity;
  const balanceVnd = await getWalletBalance(env.DB, userId);
  const walletEnough = balanceVnd >= totalVnd;
  const shortageVnd = Math.max(0, totalVnd - balanceVnd);

  const lines = [
    '🧾 <b>XÁC NHẬN ĐẶT HÀNG</b>',
    '',
    `• <b>Sản phẩm:</b> ${escapeTelegramHtml(product.name)}`,
    ...(variant ? [`• <b>Gói:</b> ${escapeTelegramHtml(variant.name)}`] : []),
    `• <b>Đơn giá:</b> ${escapeTelegramHtml(formatVnd(unitPrice))}`,
    `• <b>Số lượng:</b> <b>${draft.quantity}</b>`,
    ...(draft.customerInputValue
      ? [`• <b>Thông tin cung cấp:</b> <code>${escapeTelegramHtml(draft.customerInputValue)}</code>`]
      : []),
    `• <b>Tổng cộng:</b> <b>${escapeTelegramHtml(formatVnd(totalVnd))}</b>`,
    `• <b>Số dư ví:</b> ${escapeTelegramHtml(formatVnd(balanceVnd))}${walletEnough ? ' (đủ thanh toán)' : ` (thiếu ${escapeTelegramHtml(formatVnd(shortageVnd))})`}`,
  ];

  const decQty = Math.max(1, draft.quantity - 1);
  const incQty = Math.min(50, draft.quantity + 1);
  const rows: TelegramInlineButton[][] = [
    [
      { text: '➖', callback_data: `tg:qty:${decQty}` },
      { text: `SL: ${draft.quantity}`, callback_data: 'tg:noop' },
      { text: '➕', callback_data: `tg:qty:${incQty}` },
    ],
    ...(walletEnough
      ? [[{ text: `💳 Thanh toán ví · ${formatVnd(totalVnd)}`, callback_data: 'tg:pay:w' }]]
      : []),
    [{ text: `🏦 Chuyển khoản VietQR · ${formatVnd(totalVnd)}`, callback_data: 'tg:pay:q' }],
    ...(!walletEnough ? [[{ text: '➕ Nạp thêm vào ví', callback_data: 'tg:wal' }]] : []),
    [
      { text: '⬅️ Chi tiết SP', callback_data: `tg:p:${product.id}` },
      { text: '❌ Hủy', callback_data: 'tg:cancel' },
    ],
  ];

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function beginBuyFlow(
  env: Env,
  target: ReplyTarget,
  chatUser: TelegramChatUser,
  product: PublicProductDetail,
  variant: PublicProductVariant | null,
  nowMs: number,
): Promise<void> {
  if (product.saleStatus !== 'active' || !product.inStock) {
    await replyOrEditMenu(
      target,
      '⚠️ Sản phẩm hiện tạm hết hàng hoặc ngừng bán.',
      sanitizeInlineKeyboard([[{ text: '⬅️ Quay lại', callback_data: `tg:p:${product.id}` }]]),
    );
    return;
  }

  const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
  if (linked.status === 'unlinked') {
    await renderLinkPrompt(
      env,
      target,
      chatUser,
      'Để đặt hàng và thanh toán đồng bộ với Web, vui lòng kết nối tài khoản trước:',
      nowMs,
    );
    return;
  }
  if (linked.status === 'banned') {
    await replyOrEditMenu(target, '⛔ Tài khoản của bạn hiện đang bị khóa. Vui lòng liên hệ hỗ trợ.');
    return;
  }

  const draft: CheckoutDraft = {
    draftId: createId('tgd'),
    productId: product.id,
    variantId: variant?.id ?? null,
    quantity: 1,
    customerInputValue: null,
  };

  if (product.customerInputRequired) {
    await setSubscriberState(
      env.DB,
      chatUser.chatId,
      { kind: 'customer_input', data: { ...draft }, expiresAt: nowMs + STATE_TTL_MS },
      nowMs,
    );
    const label = product.customerInputLabel || 'Thông tin tài khoản cần nâng cấp';
    const placeholder = product.customerInputPlaceholder
      ? `\nVí dụ: <code>${escapeTelegramHtml(product.customerInputPlaceholder)}</code>`
      : '';
    await replyOrEditMenu(
      target,
      `✍️ <b>NHẬP THÔNG TIN ĐƠN HÀNG</b>\n\nSản phẩm: <b>${escapeTelegramHtml(product.name)}</b>\nVui lòng nhắn tin gửi: <b>${escapeTelegramHtml(label)}</b>${placeholder}`,
      sanitizeInlineKeyboard([[{ text: '❌ Hủy đặt hàng', callback_data: 'tg:cancel' }]]),
    );
    return;
  }

  await setSubscriberState(
    env.DB,
    chatUser.chatId,
    { kind: 'checkout', data: { ...draft }, expiresAt: nowMs + STATE_TTL_MS },
    nowMs,
  );
  await renderCheckoutConfirm(env, target, linked.user.id, draft, nowMs);
}

async function renderOrdersList(
  env: Env,
  target: ReplyTarget,
  chatUser: TelegramChatUser,
  page: number,
  nowMs: number,
): Promise<void> {
  const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
  if (linked.status === 'unlinked') {
    await renderLinkPrompt(
      env,
      target,
      chatUser,
      'Kết nối tài khoản Web để xem toàn bộ đơn hàng đã mua trên cả Web & Telegram:',
      nowMs,
    );
    return;
  }
  if (linked.status === 'banned') {
    await replyOrEditMenu(target, '⛔ Tài khoản của bạn hiện đang bị khóa.');
    return;
  }

  await expireOverdueOrdersForUser(env.DB, linked.user.id, nowMs);
  const res = await env.DB.prepare(
    `SELECT id, order_code, status, payment_status, total_vnd, created_at
     FROM orders
     WHERE user_id = ?1
     ORDER BY created_at DESC
     LIMIT 40`,
  )
    .bind(linked.user.id)
    .all<{
      id: string;
      order_code: string;
      status: string;
      payment_status: string;
      total_vnd: number;
      created_at: number;
    }>();

  const orders = res.results;
  const totalPages = Math.max(1, Math.ceil(orders.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = orders.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const lines = [
    '📦 <b>ĐƠN HÀNG CỦA BẠN</b>',
    '',
    orders.length === 0
      ? 'Bạn chưa có đơn hàng nào.'
      : `Hiển thị ${slice.length}/${orders.length} đơn gần nhất (đồng bộ Web & Telegram):`,
  ];

  const rows: TelegramInlineButton[][] = slice.map((order) => [
    {
      text: `${ORDER_STATUS_ICONS[order.status] ?? '📦'} ${order.order_code} · ${formatVnd(order.total_vnd)}`,
      callback_data: `tg:ord:${order.id}`,
    },
  ]);

  if (totalPages > 1) {
    const nav: TelegramInlineButton[] = [];
    if (safePage > 0) nav.push({ text: '⬅️ Trước', callback_data: `tg:ords:${safePage - 1}` });
    nav.push({ text: `${safePage + 1}/${totalPages}`, callback_data: 'tg:noop' });
    if (safePage < totalPages - 1) nav.push({ text: 'Sau ➡️', callback_data: `tg:ords:${safePage + 1}` });
    rows.push(nav);
  }
  const webUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/orders');
  rows.push([
    { text: '🛍️ Mua hàng', callback_data: 'tg:cats:0' },
    ...(webUrl ? [{ text: '🌐 Mở trên Web', url: webUrl }] : [{ text: '🏠 Menu', callback_data: 'tg:home' }]),
  ]);

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function renderOrderDetail(
  env: Env,
  target: ReplyTarget,
  chatUser: TelegramChatUser,
  orderId: string,
  nowMs: number,
): Promise<void> {
  const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
  if (linked.status === 'unlinked') {
    await renderLinkPrompt(env, target, chatUser, 'Vui lòng kết nối tài khoản để xem đơn hàng.', nowMs);
    return;
  }
  if (linked.status === 'banned') {
    await replyOrEditMenu(target, '⛔ Tài khoản của bạn hiện đang bị khóa.');
    return;
  }

  let order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?1 AND user_id = ?2')
    .bind(orderId, linked.user.id)
    .first<OrderRow>();
  if (!order) {
    await replyOrEditMenu(
      target,
      '❌ Không tìm thấy đơn hàng này trong tài khoản của bạn.',
      sanitizeInlineKeyboard([[{ text: '📦 Danh sách đơn', callback_data: 'tg:ords:0' }]]),
    );
    return;
  }

  if (order.status === 'pending_payment' && order.payment_status === 'unpaid') {
    const cancelled = await expireOverdueOrderById(env.DB, order.id, nowMs);
    if (cancelled) {
      order = { ...order, status: 'cancelled' };
    }
  } else if (order.payment_status === 'paid' && order.fulfillment_due === 1) {
    await ensurePaidOrderFulfilledAndCheckReadiness(env, order.id, nowMs);
    order =
      (await env.DB.prepare('SELECT * FROM orders WHERE id = ?1').bind(order.id).first<OrderRow>()) ??
      order;
  }

  const detail = await toCustomerOrderDetail(env, order, nowMs);
  const text = formatDeliveredOrderTelegramHtml(detail, { heading: '📦 <b>CHI TIẾT ĐƠN HÀNG</b>' });
  const webUrl = buildHttpsAdminUrl(env.APP_ORIGIN, `/orders/${order.id}`);
  const intentId = detail.paymentIntent?.id ? String(detail.paymentIntent.id) : null;

  const rows: TelegramInlineButton[][] = [];
  if (detail.status === 'pending_payment' && intentId) {
    rows.push([{ text: '🔄 Kiểm tra thanh toán', callback_data: `tg:chk:${intentId}` }]);
  }
  rows.push([
    { text: '⬅️ Danh sách đơn', callback_data: 'tg:ords:0' },
    ...(webUrl ? [{ text: '🌐 Mở trên Web', url: webUrl }] : [{ text: '🏠 Menu', callback_data: 'tg:home' }]),
  ]);

  await replyOrEditMenu(target, text, sanitizeInlineKeyboard(rows));
}

async function renderWalletMenu(
  env: Env,
  target: ReplyTarget,
  chatUser: TelegramChatUser,
  nowMs: number,
): Promise<void> {
  const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
  if (linked.status === 'unlinked') {
    await renderLinkPrompt(
      env,
      target,
      chatUser,
      'Kết nối tài khoản Web để xem số dư ví và nạp tiền VietQR đồng bộ:',
      nowMs,
    );
    return;
  }
  if (linked.status === 'banned') {
    await replyOrEditMenu(target, '⛔ Tài khoản của bạn hiện đang bị khóa.');
    return;
  }

  const [balanceVnd, minTopupVnd, maxTopupVnd, ledger] = await Promise.all([
    getWalletBalance(env.DB, linked.user.id),
    getSetting<number>(env.DB, 'wallet.min_topup_vnd', 10_000),
    getSetting<number>(env.DB, 'wallet.max_topup_vnd', 5_000_000),
    listWalletLedger(env.DB, linked.user.id, { limit: 5 }),
  ]);

  const lines = [
    '💳 <b>VÍ TIỆM DIGITAL</b>',
    '',
    `• <b>Số dư hiện tại:</b> <b>${escapeTelegramHtml(formatVnd(balanceVnd))}</b>`,
    `• <b>Hạn mức nạp:</b> ${escapeTelegramHtml(formatVnd(minTopupVnd))} – ${escapeTelegramHtml(formatVnd(maxTopupVnd))}`,
  ];

  if (ledger.length > 0) {
    lines.push('', '<b>Biến động gần đây:</b>');
    for (const entry of ledger) {
      const sign = entry.amount_vnd > 0 ? '+' : '';
      lines.push(
        `• ${escapeTelegramHtml(LEDGER_LABELS[entry.entry_type] ?? entry.entry_type)}: ${sign}${escapeTelegramHtml(formatVnd(entry.amount_vnd))} (${formatVietnamTime(entry.created_at)})`,
      );
    }
  }

  const quickAmounts = QUICK_TOPUP_AMOUNTS.filter(
    (amount) => amount >= minTopupVnd && amount <= maxTopupVnd,
  );
  const rows: TelegramInlineButton[][] = [];
  for (let i = 0; i < quickAmounts.length; i += 2) {
    rows.push(
      quickAmounts.slice(i, i + 2).map((amount) => ({
        text: `➕ ${formatVnd(amount)}`,
        callback_data: `tg:top:${amount}`,
      })),
    );
  }
  rows.push([{ text: '✏️ Nhập số tiền khác', callback_data: 'tg:topc' }]);
  const walletUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/wallet');
  rows.push([
    { text: '🏠 Menu chính', callback_data: 'tg:home' },
    ...(walletUrl ? [{ text: '🌐 Mở ví trên Web', url: walletUrl }] : []),
  ]);

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function handleTopupCreate(
  env: Env,
  target: ReplyTarget,
  userId: string,
  amountVnd: number,
  nowMs: number,
): Promise<void> {
  try {
    const intent = await createTopupIntent(env, { userId, amountVnd });
    await setSubscriberState(env.DB, target.chatId, null, nowMs);
    await sendVietQrPaymentCard(env, target.botToken, target.chatId, intent, {
      title: `NẠP VÍ ${formatVnd(amountVnd)}`,
    });
  } catch (error) {
    const message =
      error instanceof PaymentRefusedError
        ? error.message
        : 'Không tạo được phiếu nạp ví lúc này. Vui lòng thử lại sau.';
    await replyOrEditMenu(
      target,
      `⚠️ ${escapeTelegramHtml(message)}`,
      sanitizeInlineKeyboard([[{ text: '💳 Quay lại ví', callback_data: 'tg:wal' }]]),
    );
  }
}

async function renderAccountMenu(
  env: Env,
  target: ReplyTarget,
  chatUser: TelegramChatUser,
  subscriber: TelegramSubscriberRow,
  nowMs: number,
): Promise<void> {
  const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
  if (linked.status !== 'active') {
    await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
    return;
  }

  const label = linked.user.username ? `@${linked.user.username}` : linked.user.name;
  const tgLabel = formatTelegramDisplayName({
    username: subscriber.telegram_username,
    firstName: subscriber.first_name,
    lastName: subscriber.last_name,
  });
  const notifyEnabled = subscriber.notify_products === 1;
  const accountUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/account');

  const lines = [
    '👤 <b>TÀI KHOẢN ĐÃ KẾT NỐI</b>',
    '',
    `• <b>Tài khoản Web:</b> ${escapeTelegramHtml(label)}`,
    `• <b>Tên hiển thị:</b> ${escapeTelegramHtml(linked.user.name)}`,
    `• <b>Telegram:</b> ${escapeTelegramHtml(tgLabel)}`,
    `• <b>Thông báo SP mới / kho:</b> ${notifyEnabled ? '🔔 Đang bật' : '🔕 Đang tắt'}`,
  ];

  const rows: TelegramInlineButton[][] = [
    [
      {
        text: notifyEnabled ? '🔕 Tắt thông báo SP' : '🔔 Bật thông báo SP',
        callback_data: 'tg:ntf',
      },
      { text: '🔓 Ngắt kết nối', callback_data: 'tg:unlink' },
    ],
    [
      { text: '🏠 Menu chính', callback_data: 'tg:home' },
      ...(accountUrl ? [{ text: '🌐 Tài khoản Web', url: accountUrl }] : []),
    ],
  ];

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function renderSupportMenu(env: Env, target: ReplyTarget): Promise<void> {
  const [zaloUrl, telegramUrl, messengerUrl] = await Promise.all([
    getSetting<string>(env.DB, 'support.zalo_url', ''),
    getSetting<string>(env.DB, 'support.telegram_url', ''),
    getSetting<string>(env.DB, 'support.messenger_url', ''),
  ]);
  const ticketsUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/tickets');

  const lines = [
    '💬 <b>HỖ TRỢ & HƯỚNG DẪN</b>',
    '',
    '<b>Các lệnh nhanh:</b>',
    '• /shop — Xem danh mục & sản phẩm',
    '• /search <i>từ khóa</i> — Tìm nhanh sản phẩm',
    '• /orders — Xem đơn hàng (Web & Telegram)',
    '• /wallet — Ví & nạp tiền VietQR',
    '• /account — Quản lý kết nối tài khoản',
    '• /notify — Bật/tắt thông báo hàng mới & kho',
    '• /link <i>MÃ</i> — Kết nối từ mã trên Web',
  ];

  const rows: TelegramInlineButton[][] = [];
  const externalRow: TelegramInlineButton[] = [];
  if (zaloUrl.startsWith('https://')) externalRow.push({ text: 'Zalo', url: zaloUrl });
  if (telegramUrl.startsWith('https://')) externalRow.push({ text: 'Telegram', url: telegramUrl });
  if (messengerUrl.startsWith('https://')) externalRow.push({ text: 'Messenger', url: messengerUrl });
  if (externalRow.length > 0) rows.push(externalRow);
  if (ticketsUrl) rows.push([{ text: '🎫 Gửi Ticket bảo hành trên Web', url: ticketsUrl }]);
  rows.push([{ text: '🏠 Menu chính', callback_data: 'tg:home' }]);

  await replyOrEditMenu(target, lines.join('\n'), sanitizeInlineKeyboard(rows));
}

async function performSearch(
  env: Env,
  target: ReplyTarget,
  rawQuery: string,
  page: number,
): Promise<void> {
  const q = rawQuery.trim();
  const needle = normalizeVietnameseSearch(q);
  const all = await listPublicProducts(env.DB);
  const matched = needle
    ? all.filter((p) =>
        normalizeVietnameseSearch(`${p.name} ${p.categoryName}`).includes(needle),
      )
    : all;

  await renderProductList(env, target, {
    title: `Kết quả tìm kiếm: "${q}"`,
    products: matched,
    page,
    pageCallbackPrefix: 'tg:all',
    backCallback: 'tg:cats:0',
  });
}

/**
 * Xử lý toàn bộ tin nhắn lệnh và hội thoại của khách hàng trong chat riêng với bot Telegram.
 */
export async function handleTelegramShopMessage(
  env: Env,
  botToken: string,
  message: TelegramMessagePayload,
  nowMs: number = Date.now(),
): Promise<void> {
  const chat = message.chat;
  if (!chat || chat.id === undefined || chat.type !== 'private') {
    return;
  }

  const chatUser = extractChatUser(chat, message.from);
  const subscriber = await upsertTelegramSubscriber(env.DB, chatUser, nowMs);
  const target: ReplyTarget = {
    botToken,
    chatId: chatUser.chatId,
    canEditText: false,
    canEditCaption: false,
  };

  const text = (message.text ?? '').trim();
  if (!text) {
    await renderHomeMenu(env, target, subscriber, nowMs);
    return;
  }

  if (text.startsWith('/')) {
    const firstSpace = text.indexOf(' ');
    const rawCmd = (firstSpace >= 0 ? text.slice(0, firstSpace) : text).toLowerCase();
    const cmd = rawCmd.split('@')[0];
    const arg = (firstSpace >= 0 ? text.slice(firstSpace + 1) : '').trim();

    if (cmd === '/start') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      if (arg.startsWith('link_')) {
        const result = await consumeWebToTelegramToken(env, {
          tokenOrCode: arg.slice(5),
          chat: chatUser,
          nowMs,
        });
        const refreshed = (await upsertTelegramSubscriber(env.DB, chatUser, nowMs));
        if (result.ok) {
          const label = result.user.username ? `@${result.user.username}` : result.user.name;
          await renderHomeMenu(
            env,
            target,
            refreshed,
            nowMs,
            `✅ <b>Đã kết nối tài khoản Web ${escapeTelegramHtml(label)}!</b>`,
          );
          return;
        }
        await renderHomeMenu(env, target, refreshed, nowMs, `⚠️ ${escapeTelegramHtml(result.error)}`);
        return;
      }

      if (arg.startsWith('p_')) {
        const product = await getPublicProductById(env.DB, arg.slice(2));
        if (product) {
          await renderProductDetail(env, target, product);
          return;
        }
      }

      await renderHomeMenu(env, target, subscriber, nowMs);
      return;
    }

    if (cmd === '/shop' || cmd === '/menu') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      await renderCategories(env, target, 0);
      return;
    }

    if (cmd === '/search') {
      if (arg) {
        await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
        await performSearch(env, target, arg, 0);
        return;
      }
      await setSubscriberState(
        env.DB,
        chatUser.chatId,
        { kind: 'search', data: {}, expiresAt: nowMs + STATE_TTL_MS },
        nowMs,
      );
      await sendTelegramMessage(
        botToken,
        chatUser.chatId,
        '🔎 Vui lòng nhắn tên sản phẩm hoặc danh mục bạn muốn tìm:',
        {
          parseMode: 'HTML',
          replyMarkup: sanitizeInlineKeyboard([[{ text: '❌ Hủy', callback_data: 'tg:cancel' }]]),
        },
      );
      return;
    }

    if (cmd === '/orders') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      await renderOrdersList(env, target, chatUser, 0, nowMs);
      return;
    }

    if (cmd === '/wallet') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      await renderWalletMenu(env, target, chatUser, nowMs);
      return;
    }

    if (cmd === '/account') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      await renderAccountMenu(env, target, chatUser, subscriber, nowMs);
      return;
    }

    if (cmd === '/link') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      if (!arg) {
        await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
        return;
      }
      const result = await consumeWebToTelegramToken(env, {
        tokenOrCode: arg,
        chat: chatUser,
        nowMs,
      });
      const refreshed = await upsertTelegramSubscriber(env.DB, chatUser, nowMs);
      if (result.ok) {
        const label = result.user.username ? `@${result.user.username}` : result.user.name;
        await renderHomeMenu(
          env,
          target,
          refreshed,
          nowMs,
          `✅ <b>Đã kết nối tài khoản Web ${escapeTelegramHtml(label)}!</b>`,
        );
      } else {
        await sendTelegramMessage(botToken, chatUser.chatId, `⚠️ ${escapeTelegramHtml(result.error)}`, {
          parseMode: 'HTML',
          replyMarkup: sanitizeInlineKeyboard([[{ text: '🔗 Hướng dẫn kết nối', callback_data: 'tg:link' }]]),
        });
      }
      return;
    }

    if (cmd === '/unlink') {
      await sendTelegramMessage(
        botToken,
        chatUser.chatId,
        'Bạn chắc chắn muốn ngắt kết nối tài khoản Web khỏi Telegram này?',
        {
          parseMode: 'HTML',
          replyMarkup: sanitizeInlineKeyboard([
            [
              { text: '🔓 Xác nhận ngắt', callback_data: 'tg:unlink:ok' },
              { text: 'Hủy', callback_data: 'tg:home' },
            ],
          ]),
        },
      );
      return;
    }

    if (cmd === '/notify') {
      const nextValue = subscriber.notify_products !== 1;
      await toggleSubscriberNotifications(env.DB, chatUser.chatId, nextValue, nowMs);
      await sendTelegramMessage(
        botToken,
        chatUser.chatId,
        nextValue
          ? '🔔 Đã <b>bật</b> thông báo sản phẩm mới & bổ sung tồn kho.'
          : '🔕 Đã <b>tắt</b> thông báo sản phẩm mới & bổ sung tồn kho.',
        {
          parseMode: 'HTML',
          replyMarkup: sanitizeInlineKeyboard([[{ text: '🏠 Menu chính', callback_data: 'tg:home' }]]),
        },
      );
      return;
    }

    if (cmd === '/help') {
      await renderSupportMenu(env, target);
      return;
    }

    await renderHomeMenu(env, target, subscriber, nowMs);
    return;
  }

  const activeState = getActiveStateKind(subscriber, nowMs);
  if (activeState === 'search') {
    await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
    await performSearch(env, target, text, 0);
    return;
  }

  if (activeState === 'customer_input') {
    const draft = parseDraft(subscriber, nowMs);
    if (!draft) {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      await renderHomeMenu(env, target, subscriber, nowMs, '⚠️ Phiên đặt hàng đã hết hạn. Vui lòng chọn lại sản phẩm.');
      return;
    }
    const cleanInput = text.slice(0, 300);
    const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
    if (linked.status !== 'active') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
      return;
    }
    const nextDraft: CheckoutDraft = {
      ...draft,
      draftId: createId('tgd'),
      customerInputValue: cleanInput,
    };
    await setSubscriberState(
      env.DB,
      chatUser.chatId,
      { kind: 'checkout', data: { ...nextDraft }, expiresAt: nowMs + STATE_TTL_MS },
      nowMs,
    );
    await renderCheckoutConfirm(env, target, linked.user.id, nextDraft, nowMs);
    return;
  }

  if (activeState === 'topup_amount') {
    const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
    if (linked.status !== 'active') {
      await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
      await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
      return;
    }
    const amountVnd = parseVndInput(text);
    if (!amountVnd) {
      await sendTelegramMessage(
        botToken,
        chatUser.chatId,
        '⚠️ Số tiền không hợp lệ. Vui lòng nhập số nguyên VNĐ, ví dụ: <code>50000</code>',
        {
          parseMode: 'HTML',
          replyMarkup: sanitizeInlineKeyboard([[{ text: '❌ Hủy', callback_data: 'tg:cancel' }]]),
        },
      );
      return;
    }
    await handleTopupCreate(env, target, linked.user.id, amountVnd, nowMs);
    return;
  }

  if (activeState === 'link_code') {
    await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
    const result = await consumeWebToTelegramToken(env, {
      tokenOrCode: text,
      chat: chatUser,
      nowMs,
    });
    const refreshed = await upsertTelegramSubscriber(env.DB, chatUser, nowMs);
    if (result.ok) {
      const label = result.user.username ? `@${result.user.username}` : result.user.name;
      await renderHomeMenu(
        env,
        target,
        refreshed,
        nowMs,
        `✅ <b>Đã kết nối tài khoản Web ${escapeTelegramHtml(label)}!</b>`,
      );
      return;
    }
    await sendTelegramMessage(botToken, chatUser.chatId, `⚠️ ${escapeTelegramHtml(result.error)}`, {
      parseMode: 'HTML',
      replyMarkup: sanitizeInlineKeyboard([[{ text: '🏠 Menu chính', callback_data: 'tg:home' }]]),
    });
    return;
  }

  await sendTelegramMessage(
    botToken,
    chatUser.chatId,
    '👋 Bạn có thể bấm nút bên dưới để xem danh mục hoặc tìm sản phẩm:',
    {
      replyMarkup: sanitizeInlineKeyboard([
        [
          { text: '🏠 Mở Menu cửa hàng', callback_data: 'tg:home' },
          { text: '🔎 Tìm sản phẩm', callback_data: 'tg:search' },
        ],
      ]),
    },
  );
}

/**
 * Xử lý toàn bộ nút bấm inline tiền tố `tg:` trong chat riêng của khách hàng.
 */
export async function handleTelegramShopCallback(
  env: Env,
  botToken: string,
  query: TelegramCallbackQueryPayload,
  nowMs: number = Date.now(),
): Promise<void> {
  const callbackId = query.id ?? '';
  const message = query.message;
  const chat = message?.chat;
  const data = (query.data ?? '').trim();

  if (!chat || chat.id === undefined || chat.type !== 'private') {
    if (callbackId) {
      await answerCallbackQuery(botToken, callbackId, {
        text: 'Vui lòng mở chat riêng với bot để mua hàng.',
        showAlert: true,
      });
    }
    return;
  }

  const chatUser = extractChatUser(chat, query.from);
  const subscriber = await upsertTelegramSubscriber(env.DB, chatUser, nowMs);
  const target: ReplyTarget = {
    botToken,
    chatId: chatUser.chatId,
    editMessageId: message?.message_id,
    canEditText: Boolean(message?.text && !message?.photo),
    canEditCaption: Boolean(message?.photo),
  };

  if (data === 'tg:noop') {
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    return;
  }

  if (data === 'tg:cancel') {
    await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
    if (callbackId) await answerCallbackQuery(botToken, callbackId, { text: 'Đã hủy.' });
    await renderHomeMenu(env, target, subscriber, nowMs);
    return;
  }

  if (data === 'tg:home') {
    await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderHomeMenu(env, target, subscriber, nowMs);
    return;
  }

  if (data.startsWith('tg:cats:')) {
    const page = Number(data.slice('tg:cats:'.length)) || 0;
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderCategories(env, target, page);
    return;
  }

  if (data.startsWith('tg:cat:')) {
    const rest = data.slice('tg:cat:'.length);
    const sep = rest.lastIndexOf(':');
    const catId = sep > 0 ? rest.slice(0, sep) : rest;
    const page = sep > 0 ? Number(rest.slice(sep + 1)) || 0 : 0;
    const [categories, products] = await Promise.all([
      listPublicCategories(env.DB),
      listPublicProducts(env.DB, { categoryId: catId }),
    ]);
    const category = categories.find((c) => c.id === catId);
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderProductList(env, target, {
      title: category?.name ?? 'Danh mục sản phẩm',
      description: category?.description,
      logoUrl: category?.logoUrl,
      editCaptionInPlace: Boolean(target.canEditCaption && target.editMessageId),
      products,
      page,
      pageCallbackPrefix: `tg:cat:${catId}`,
      backCallback: 'tg:cats:0',
    });
    return;
  }

  if (data.startsWith('tg:all:')) {
    const page = Number(data.slice('tg:all:'.length)) || 0;
    const products = await listPublicProducts(env.DB);
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderProductList(env, target, {
      title: 'Tất cả sản phẩm',
      products,
      page,
      pageCallbackPrefix: 'tg:all',
      backCallback: 'tg:cats:0',
    });
    return;
  }

  if (data === 'tg:search') {
    await setSubscriberState(
      env.DB,
      chatUser.chatId,
      { kind: 'search', data: {}, expiresAt: nowMs + STATE_TTL_MS },
      nowMs,
    );
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await replyOrEditMenu(
      target,
      '🔎 Vui lòng nhắn tên sản phẩm hoặc danh mục bạn muốn tìm:',
      sanitizeInlineKeyboard([[{ text: '❌ Hủy', callback_data: 'tg:cancel' }]]),
    );
    return;
  }

  if (data.startsWith('tg:p:')) {
    const product = await getPublicProductById(env.DB, data.slice('tg:p:'.length));
    if (!product) {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Sản phẩm không còn tồn tại hoặc đã ẩn.',
          showAlert: true,
        });
      }
      return;
    }
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderProductDetail(env, target, product);
    return;
  }

  if (data.startsWith('tg:v:')) {
    const found = await getPublicVariantWithProduct(env.DB, data.slice('tg:v:'.length));
    if (!found) {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Gói sản phẩm không còn tồn tại.',
          showAlert: true,
        });
      }
      return;
    }
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderProductDetail(env, target, found.product, found.variant.id);
    return;
  }

  if (data.startsWith('tg:buy:')) {
    const product = await getPublicProductById(env.DB, data.slice('tg:buy:'.length));
    if (!product) {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Sản phẩm không còn tồn tại.',
          showAlert: true,
        });
      }
      return;
    }
    const defaultVariant =
      product.variants.find((v) => v.isDefault) ?? product.variants[0] ?? null;
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await beginBuyFlow(env, target, chatUser, product, defaultVariant, nowMs);
    return;
  }

  if (data.startsWith('tg:bv:')) {
    const found = await getPublicVariantWithProduct(env.DB, data.slice('tg:bv:'.length));
    if (!found) {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Gói sản phẩm không còn tồn tại.',
          showAlert: true,
        });
      }
      return;
    }
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await beginBuyFlow(env, target, chatUser, found.product, found.variant, nowMs);
    return;
  }

  if (data.startsWith('tg:qty:')) {
    const nextQty = Number(data.slice('tg:qty:'.length));
    const draft = parseDraft(subscriber, nowMs);
    const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
    if (!draft || linked.status !== 'active') {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Phiên đặt hàng đã hết hạn. Vui lòng chọn lại sản phẩm.',
          showAlert: true,
        });
      }
      return;
    }
    const clampedQty = Number.isInteger(nextQty) ? Math.min(50, Math.max(1, nextQty)) : 1;
    const updatedDraft: CheckoutDraft = {
      ...draft,
      draftId: createId('tgd'),
      quantity: clampedQty,
    };
    await setSubscriberState(
      env.DB,
      chatUser.chatId,
      { kind: 'checkout', data: { ...updatedDraft }, expiresAt: nowMs + STATE_TTL_MS },
      nowMs,
    );
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderCheckoutConfirm(env, target, linked.user.id, updatedDraft, nowMs);
    return;
  }

  if (data === 'tg:pay:w' || data === 'tg:pay:q') {
    const draft = parseDraft(subscriber, nowMs);
    const activeState = getActiveStateKind(subscriber, nowMs);
    const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
    if (linked.status === 'unlinked') {
      if (callbackId) await answerCallbackQuery(botToken, callbackId);
      await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
      return;
    }
    if (linked.status === 'banned') {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Tài khoản của bạn đã bị khóa.',
          showAlert: true,
        });
      }
      return;
    }
    if (!draft || activeState !== 'checkout') {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Phiên đặt hàng đã hết hạn hoặc đang xử lý. Kiểm tra mục Đơn hàng.',
          showAlert: true,
        });
      }
      return;
    }

    const paymentMethod = data === 'tg:pay:w' ? 'wallet' : 'bank_qr';
    if (callbackId) {
      await answerCallbackQuery(botToken, callbackId, {
        text: paymentMethod === 'wallet' ? 'Đang xử lý đơn hàng...' : 'Đang tạo mã VietQR...',
      });
    }

    const result = await createOrder(env, {
      userId: linked.user.id,
      items: [
        {
          productId: draft.productId,
          ...(draft.variantId ? { variantId: draft.variantId } : {}),
          quantity: draft.quantity,
          ...(draft.customerInputValue ? { customerInputValue: draft.customerInputValue } : {}),
        },
      ],
      paymentMethod,
      idempotencyKey: `tg_${draft.draftId}_${paymentMethod}`,
      nowMs,
    });

    if (!result.ok || !result.order) {
      const errorText = result.error ?? 'Không thể tạo đơn hàng.';
      await replyOrEditMenu(
        target,
        `⚠️ ${escapeTelegramHtml(errorText)}`,
        sanitizeInlineKeyboard([
          ...(result.statusCode === 402 ? [[{ text: '➕ Nạp thêm vào ví', callback_data: 'tg:wal' }]] : []),
          [{ text: '⬅️ Quay lại xác nhận', callback_data: `tg:p:${draft.productId}` }],
        ]),
      );
      return;
    }

    await setSubscriberState(env.DB, chatUser.chatId, null, nowMs);

    if (paymentMethod === 'bank_qr' && result.paymentIntent) {
      await sendVietQrPaymentCard(env, botToken, chatUser.chatId, result.paymentIntent, {
        title: `THANH TOÁN ĐƠN ${result.order.order_code}`,
        orderCode: result.order.order_code,
        orderId: result.order.id,
      });
      return;
    }

    const [detail, remainingBalanceVnd] = await Promise.all([
      toCustomerOrderDetail(env, result.order, nowMs),
      getWalletBalance(env.DB, linked.user.id),
    ]);
    const text = formatDeliveredOrderTelegramHtml(detail, {
      heading: result.replayed ? '📦 <b>ĐƠN HÀNG CỦA BẠN</b>' : '✅ <b>ĐẶT HÀNG THÀNH CÔNG</b>',
      remainingBalanceVnd,
    });
    const orderUrl = buildHttpsAdminUrl(env.APP_ORIGIN, `/orders/${result.order.id}`);
    await replyOrEditMenu(
      target,
      text,
      sanitizeInlineKeyboard([
        [
          { text: '📦 Xem đơn hàng', callback_data: `tg:ord:${result.order.id}` },
          { text: '🛍️ Mua tiếp', callback_data: 'tg:cats:0' },
        ],
        ...(orderUrl ? [[{ text: '🌐 Mở trên Web', url: orderUrl }]] : []),
      ]),
    );
    return;
  }

  if (data.startsWith('tg:chk:')) {
    const intentId = data.slice('tg:chk:'.length);
    const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
    if (linked.status !== 'active') {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Vui lòng kết nối tài khoản trước.',
          showAlert: true,
        });
      }
      return;
    }

    const intent = await env.DB.prepare('SELECT * FROM payment_intents WHERE id = ?1')
      .bind(intentId)
      .first<PaymentIntentRow>();
    if (!intent || intent.user_id !== linked.user.id) {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: 'Không tìm thấy phiếu thanh toán.',
          showAlert: true,
        });
      }
      return;
    }

    const effectiveStatus = await expireOverduePaymentIntentById(env.DB, intent, nowMs);
    if (effectiveStatus === 'expired') {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: '⏳ Phiếu thanh toán đã hết hạn.',
          showAlert: true,
        });
      }
      return;
    }

    if (effectiveStatus === 'matched') {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, {
          text: '✅ Đã nhận thanh toán!',
        });
      }
      if (intent.kind === 'order' && intent.order_id) {
        await ensurePaidOrderFulfilledAndCheckReadiness(env, intent.order_id, nowMs);
        await renderOrderDetail(env, target, chatUser, intent.order_id, nowMs);
      } else {
        await renderWalletMenu(env, target, chatUser, nowMs);
      }
      return;
    }

    await readHubPayment(env, intent.id).catch(() => undefined);
    if (callbackId) {
      await answerCallbackQuery(botToken, callbackId, {
        text: '⏳ Chưa ghi nhận tiền về. Bot sẽ tự gửi hàng ngay khi ngân hàng báo tiền!',
        showAlert: true,
      });
    }
    return;
  }

  if (data.startsWith('tg:ords:')) {
    const page = Number(data.slice('tg:ords:'.length)) || 0;
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderOrdersList(env, target, chatUser, page, nowMs);
    return;
  }

  if (data.startsWith('tg:ord:')) {
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderOrderDetail(env, target, chatUser, data.slice('tg:ord:'.length), nowMs);
    return;
  }

  if (data === 'tg:wal') {
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderWalletMenu(env, target, chatUser, nowMs);
    return;
  }

  if (data.startsWith('tg:top:')) {
    const amountVnd = Number(data.slice('tg:top:'.length));
    const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
    if (linked.status !== 'active') {
      if (callbackId) await answerCallbackQuery(botToken, callbackId);
      await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
      return;
    }
    if (!Number.isInteger(amountVnd) || amountVnd <= 0) {
      if (callbackId) {
        await answerCallbackQuery(botToken, callbackId, { text: 'Số tiền không hợp lệ.', showAlert: true });
      }
      return;
    }
    if (callbackId) await answerCallbackQuery(botToken, callbackId, { text: 'Đang tạo mã nạp tiền...' });
    await handleTopupCreate(env, target, linked.user.id, amountVnd, nowMs);
    return;
  }

  if (data === 'tg:topc') {
    const linked = await resolveActiveLinkedUser(env, chatUser.chatId, nowMs);
    if (linked.status !== 'active') {
      if (callbackId) await answerCallbackQuery(botToken, callbackId);
      await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
      return;
    }
    await setSubscriberState(
      env.DB,
      chatUser.chatId,
      { kind: 'topup_amount', data: {}, expiresAt: nowMs + STATE_TTL_MS },
      nowMs,
    );
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await replyOrEditMenu(
      target,
      '✏️ Vui lòng nhắn số tiền muốn nạp vào ví (VNĐ), ví dụ: <code>50000</code>',
      sanitizeInlineKeyboard([[{ text: '❌ Hủy', callback_data: 'tg:cancel' }]]),
    );
    return;
  }

  if (data === 'tg:acc') {
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderAccountMenu(env, target, chatUser, subscriber, nowMs);
    return;
  }

  if (data === 'tg:link') {
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderLinkPrompt(env, target, chatUser, undefined, nowMs);
    return;
  }

  if (data === 'tg:unlink') {
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await replyOrEditMenu(
      target,
      'Bạn chắc chắn muốn ngắt kết nối tài khoản Web khỏi Telegram này?',
      sanitizeInlineKeyboard([
        [
          { text: '🔓 Xác nhận ngắt', callback_data: 'tg:unlink:ok' },
          { text: 'Hủy', callback_data: 'tg:acc' },
        ],
      ]),
    );
    return;
  }

  if (data === 'tg:unlink:ok') {
    await unlinkTelegramByChatId(env, chatUser.chatId, nowMs);
    const refreshed = await upsertTelegramSubscriber(env.DB, chatUser, nowMs);
    if (callbackId) await answerCallbackQuery(botToken, callbackId, { text: 'Đã ngắt kết nối.' });
    await renderHomeMenu(env, target, refreshed, nowMs, 'ℹ️ Đã ngắt kết nối tài khoản Web.');
    return;
  }

  if (data === 'tg:ntf') {
    const nextValue = subscriber.notify_products !== 1;
    await toggleSubscriberNotifications(env.DB, chatUser.chatId, nextValue, nowMs);
    const refreshed = await upsertTelegramSubscriber(env.DB, chatUser, nowMs);
    if (callbackId) {
      await answerCallbackQuery(botToken, callbackId, {
        text: nextValue ? '🔔 Đã bật thông báo SP mới & tồn kho.' : '🔕 Đã tắt thông báo.',
      });
    }
    await renderHomeMenu(env, target, refreshed, nowMs);
    return;
  }

  if (data === 'tg:sup') {
    if (callbackId) await answerCallbackQuery(botToken, callbackId);
    await renderSupportMenu(env, target);
    return;
  }

  if (callbackId) {
    await answerCallbackQuery(botToken, callbackId, { text: 'Thao tác không được hỗ trợ.' });
  }
}
