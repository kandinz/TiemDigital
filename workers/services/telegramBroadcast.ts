import type { Env } from '../types.ts';
import { createId } from '../lib/ids.ts';
import { formatVnd } from '../lib/pricing.ts';
import { getPublicProductById, type PublicProductSummary } from './catalog.ts';
import {
  buildHttpsAdminUrl,
  escapeTelegramHtml,
  formatVietnamTime,
  isTelegramBlockedError,
  resolveTelegramBotConfig,
  resolveTelegramBotUsername,
  sanitizeInlineKeyboard,
  sendTelegramMessage,
  type TelegramInlineButton,
  type TelegramInlineKeyboardMarkup,
} from './notifications.ts';
import { toCustomerOrderDetail, type OrderRow } from './orders.ts';
import { getSubscriberByUserId, markSubscriberBlocked } from './telegramLink.ts';

const RESTOCK_COOLDOWN_MS = 5 * 60 * 1000;
const BROADCAST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_SENDS_PER_RUN = 25;
const TELEGRAM_MAX_MESSAGE_LENGTH = 3800;

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending_payment: 'Chờ thanh toán',
  preparing: 'Đang chuẩn bị giao',
  partial: 'Đã giao một phần',
  delivered: 'Đã giao đủ',
  cancelled: 'Đã hủy',
};

function formatWarrantyText(warrantyType: string, warrantyDuration: number): string {
  if (warrantyType === 'lifetime') return 'Trọn đời';
  if (warrantyType === 'days' && warrantyDuration > 0) return `${warrantyDuration} ngày`;
  if (warrantyType === 'months' && warrantyDuration > 0) return `${warrantyDuration} tháng`;
  return 'Không bảo hành';
}

function formatProductPriceLabel(product: PublicProductSummary): string {
  if (product.variants.length > 0) {
    const prices = product.variants.map((v) => v.priceVnd);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    if (maxPrice > minPrice) {
      return `Từ ${formatVnd(minPrice)}`;
    }
    return formatVnd(minPrice);
  }
  return formatVnd(product.priceVnd);
}

function buildProductBroadcastPayload(
  product: PublicProductSummary,
  kind: 'new_product' | 'restock',
  appOrigin: string | undefined,
): { messageHtml: string; replyMarkup: TelegramInlineKeyboardMarkup | undefined } {
  const title =
    kind === 'new_product' ? '🆕 <b>SẢN PHẨM MỚI LÊN KỆ</b>' : '📦 <b>ĐÃ BỔ SUNG TỒN KHO</b>';
  const stockLine =
    kind === 'restock'
      ? 'Đã bổ sung hàng mới — Sẵn sàng giao ngay!'
      : product.inStock
        ? 'Còn hàng — Sẵn sàng giao'
        : 'Sắp mở kho';
  const priceLabel = formatProductPriceLabel(product);
  const warrantyLabel = formatWarrantyText(product.warrantyType, product.warrantyDuration);

  const lines = [
    title,
    '',
    `• <b>Sản phẩm:</b> ${escapeTelegramHtml(product.name)}`,
    `• <b>Danh mục:</b> ${escapeTelegramHtml(product.categoryName)}`,
    `• <b>Giá bán:</b> <b>${escapeTelegramHtml(priceLabel)}</b>`,
    ...(product.variants.length > 0
      ? [`• <b>Số gói:</b> ${product.variants.length} lựa chọn`]
      : []),
    `• <b>Bảo hành:</b> ${escapeTelegramHtml(warrantyLabel)}`,
    `• <b>Trạng thái:</b> ${escapeTelegramHtml(stockLine)}`,
  ];

  const webUrl = buildHttpsAdminUrl(appOrigin, `/products/${encodeURIComponent(product.slug)}`);
  const row: TelegramInlineButton[] = [
    { text: '🛒 Xem & Mua ngay', callback_data: `tg:p:${product.id}` },
    ...(webUrl ? [{ text: '🌐 Mở trên Web', url: webUrl }] : []),
  ];

  return {
    messageHtml: lines.join('\n'),
    replyMarkup: sanitizeInlineKeyboard([row]),
  };
}

function buildChannelBroadcastMarkup(
  product: PublicProductSummary,
  botUsername: string,
  appOrigin: string | undefined,
): TelegramInlineKeyboardMarkup | undefined {
  const webUrl = buildHttpsAdminUrl(appOrigin, `/products/${encodeURIComponent(product.slug)}`);
  const botDeepLink = botUsername
    ? `https://t.me/${botUsername}?start=p_${product.id}`
    : null;
  const row: TelegramInlineButton[] = [
    ...(botDeepLink ? [{ text: '🤖 Mua qua Telegram', url: botDeepLink }] : []),
    ...(webUrl ? [{ text: '🌐 Mở trên Web', url: webUrl }] : []),
  ];
  return sanitizeInlineKeyboard(row.length > 0 ? [row] : undefined);
}

/**
 * Đưa một thông báo sản phẩm mới hoặc bổ sung tồn kho vào hàng đợi gửi trên D1.
 * Không lộ giá vốn hay số lượng tồn kho và tự chống gửi lặp restock trong 5 phút.
 */
export async function enqueueProductTelegramBroadcast(
  env: Env,
  params: { kind: 'new_product' | 'restock'; productId: string; nowMs?: number },
): Promise<string | null> {
  const config = await resolveTelegramBotConfig(env);
  if (!config || !config.broadcastEnabled) {
    return null;
  }

  const nowMs = params.nowMs ?? Date.now();
  const product = await getPublicProductById(env.DB, params.productId);
  if (!product || product.saleStatus !== 'active') {
    return null;
  }

  if (params.kind === 'restock') {
    const recent = await env.DB.prepare(
      `SELECT id FROM telegram_broadcasts
       WHERE product_id = ?1 AND kind = 'restock' AND created_at > ?2
       LIMIT 1`,
    )
      .bind(params.productId, nowMs - RESTOCK_COOLDOWN_MS)
      .first();
    if (recent) {
      return null;
    }
  }

  const subCount = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM telegram_subscribers WHERE notify_products = 1 AND is_blocked = 0`,
  ).first<{ cnt: number }>();
  const hasSubscribers = Number(subCount?.cnt ?? 0) > 0;
  if (!hasSubscribers && !config.broadcastChannelId) {
    return null;
  }

  const { messageHtml, replyMarkup } = buildProductBroadcastPayload(
    product,
    params.kind,
    env.APP_ORIGIN,
  );
  const id = createId('tgb');
  await env.DB.prepare(
    `INSERT INTO telegram_broadcasts (
      id, kind, product_id, message_html, reply_markup_json,
      status, last_subscriber_rowid, sent_count, failed_count, channel_sent,
      created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', 0, 0, 0, 0, ?6, ?6)`,
  )
    .bind(
      id,
      params.kind,
      product.id,
      messageHtml,
      replyMarkup ? JSON.stringify(replyMarkup) : null,
      nowMs,
    )
    .run();

  return id;
}

interface BroadcastRow {
  id: string;
  kind: 'new_product' | 'restock';
  product_id: string;
  message_html: string;
  reply_markup_json: string | null;
  last_subscriber_rowid: number;
  sent_count: number;
  failed_count: number;
  channel_sent: number;
}

/**
 * Xả hàng đợi thông báo sản phẩm mới/tồn kho theo lô nhỏ an toàn cho Worker subrequest limit.
 */
export async function processPendingTelegramBroadcasts(
  env: Env,
  nowMs: number = Date.now(),
  options?: { maxSends?: number },
): Promise<{ processed: number; sent: number; failed: number }> {
  const config = await resolveTelegramBotConfig(env);
  if (!config || !config.broadcastEnabled) {
    return { processed: 0, sent: 0, failed: 0 };
  }

  let budget = Math.max(1, options?.maxSends ?? DEFAULT_MAX_SENDS_PER_RUN);
  const pending = await env.DB.prepare(
    `SELECT id, kind, product_id, message_html, reply_markup_json,
            last_subscriber_rowid, sent_count, failed_count, channel_sent
     FROM telegram_broadcasts
     WHERE status = 'pending'
     ORDER BY created_at ASC
     LIMIT 3`,
  ).all<BroadcastRow>();

  let processed = 0;
  let totalSent = 0;
  let totalFailed = 0;

  for (const job of pending.results) {
    if (budget <= 0) break;
    processed += 1;

    let sentCount = Number(job.sent_count ?? 0);
    let failedCount = Number(job.failed_count ?? 0);
    let lastRowId = Number(job.last_subscriber_rowid ?? 0);
    let channelSent = Number(job.channel_sent ?? 0);
    let replyMarkup: TelegramInlineKeyboardMarkup | undefined;
    if (job.reply_markup_json) {
      try {
        replyMarkup = JSON.parse(job.reply_markup_json) as TelegramInlineKeyboardMarkup;
      } catch {
        replyMarkup = undefined;
      }
    }

    if (channelSent === 0 && config.broadcastChannelId && budget > 0) {
      const product = await getPublicProductById(env.DB, job.product_id);
      const botUsername =
        config.botUsername || (await resolveTelegramBotUsername(env, config.botToken));
      const channelMarkup = product
        ? buildChannelBroadcastMarkup(product, botUsername, env.APP_ORIGIN)
        : undefined;
      const res = await sendTelegramMessage(
        config.botToken,
        config.broadcastChannelId,
        job.message_html,
        { parseMode: 'HTML', replyMarkup: channelMarkup },
      );
      channelSent = 1;
      budget -= 1;
      if (res.ok) {
        sentCount += 1;
        totalSent += 1;
      } else {
        failedCount += 1;
        totalFailed += 1;
        console.warn('Telegram channel broadcast failed', {
          broadcastId: job.id,
          channelId: config.broadcastChannelId,
          error: res.error,
        });
      }
    }

    let nextStatus: 'pending' | 'done' = 'pending';
    if (budget > 0) {
      const subs = await env.DB.prepare(
        `SELECT rowid AS rid, chat_id
         FROM telegram_subscribers
         WHERE rowid > ?1 AND notify_products = 1 AND is_blocked = 0
         ORDER BY rowid ASC
         LIMIT ?2`,
      )
        .bind(lastRowId, budget + 1)
        .all<{ rid: number; chat_id: string }>();

      const batch = subs.results.slice(0, budget);
      const hasMore = subs.results.length > budget;

      for (const sub of batch) {
        lastRowId = Number(sub.rid);
        budget -= 1;
        const res = await sendTelegramMessage(config.botToken, sub.chat_id, job.message_html, {
          parseMode: 'HTML',
          replyMarkup,
        });
        if (res.ok) {
          sentCount += 1;
          totalSent += 1;
        } else {
          failedCount += 1;
          totalFailed += 1;
          if (isTelegramBlockedError(res)) {
            await markSubscriberBlocked(env.DB, sub.chat_id, nowMs);
          }
        }
      }

      if (!hasMore) {
        nextStatus = 'done';
      }
    }

    await env.DB.prepare(
      `UPDATE telegram_broadcasts
       SET status = ?1, last_subscriber_rowid = ?2, sent_count = ?3,
           failed_count = ?4, channel_sent = ?5, updated_at = ?6
       WHERE id = ?7`,
    )
      .bind(nextStatus, lastRowId, sentCount, failedCount, channelSent, nowMs, job.id)
      .run();
  }

  return { processed, sent: totalSent, failed: totalFailed };
}

/**
 * Đưa thông báo vào hàng đợi và cố gắng gửi ngay lô đầu tiên (an toàn để gọi trong waitUntil).
 */
export async function dispatchProductBroadcast(
  env: Env,
  params: { kind: 'new_product' | 'restock'; productId: string; nowMs?: number },
): Promise<void> {
  try {
    const id = await enqueueProductTelegramBroadcast(env, params);
    if (id) {
      await processPendingTelegramBroadcasts(env, params.nowMs ?? Date.now(), {
        maxSends: DEFAULT_MAX_SENDS_PER_RUN,
      });
    }
  } catch (error) {
    console.error('Telegram product broadcast failed', {
      productId: params.productId,
      kind: params.kind,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Dọn các bản ghi hàng đợi broadcast đã hoàn tất quá 30 ngày.
 */
export async function cleanupOldTelegramBroadcasts(
  db: D1Database,
  nowMs: number = Date.now(),
): Promise<void> {
  await db
    .prepare(`DELETE FROM telegram_broadcasts WHERE status = 'done' AND updated_at <= ?1`)
    .bind(nowMs - BROADCAST_RETENTION_MS)
    .run();
}

type CustomerOrderDetailDto = Awaited<ReturnType<typeof toCustomerOrderDetail>>;

/**
 * Định dạng chi tiết đơn hàng đã giao (kèm mã hàng trong thẻ code dễ sao chép) cho khách trên Telegram.
 */
export function formatDeliveredOrderTelegramHtml(
  detail: CustomerOrderDetailDto,
  options?: { heading?: string; note?: string; remainingBalanceVnd?: number | null },
): string {
  const statusLabel = ORDER_STATUS_LABELS[detail.status] ?? detail.status;
  const heading = options?.heading ?? '📦 <b>CẬP NHẬT ĐƠN HÀNG</b>';

  const lines: string[] = [
    heading,
    '',
    `• <b>Mã đơn:</b> <code>${escapeTelegramHtml(detail.orderCode)}</code>`,
    `• <b>Trạng thái:</b> ${escapeTelegramHtml(statusLabel)}`,
    `• <b>Tổng tiền:</b> <b>${escapeTelegramHtml(formatVnd(Number(detail.totalVnd ?? 0)))}</b>`,
  ];

  if (options?.remainingBalanceVnd !== undefined && options.remainingBalanceVnd !== null) {
    lines.push(
      `• <b>Số dư ví còn lại:</b> ${escapeTelegramHtml(formatVnd(options.remainingBalanceVnd))}`,
    );
  }
  if (options?.note?.trim()) {
    lines.push(`• <b>Ghi chú:</b> ${escapeTelegramHtml(options.note.trim())}`);
  }

  let hasActiveUnits = false;
  for (const item of detail.items) {
    lines.push('');
    lines.push(
      `🛍️ <b>${escapeTelegramHtml(item.productName)}</b> × ${item.quantity} (đã giao ${item.deliveredQuantity}/${item.quantity})`,
    );
    const activeUnits = item.deliveredUnits.filter((unit) => unit.status === 'active');
    if (activeUnits.length > 0) {
      hasActiveUnits = true;
      for (const unit of activeUnits) {
        const payload = typeof unit.payload === 'string' && unit.payload ? unit.payload : '(Không đọc được nội dung)';
        const warrantyPart =
          unit.warrantyType === 'lifetime'
            ? 'BH trọn đời'
            : unit.warrantyExpiresAt
              ? `BH đến ${formatVietnamTime(Number(unit.warrantyExpiresAt))}`
              : 'Không BH';
        lines.push(`<code>${escapeTelegramHtml(payload)}</code>`);
        lines.push(`<i>${escapeTelegramHtml(warrantyPart)}</i>`);
      }
    }
  }

  if (!hasActiveUnits) {
    if (detail.status === 'pending_payment') {
      lines.push('', '⏳ Đơn hàng đang chờ thanh toán chuyển khoản VietQR.');
    } else if (detail.status === 'preparing' || detail.status === 'partial') {
      lines.push(
        '',
        '⏳ Hệ thống đang xử lý giao hàng. Bạn sẽ nhận được thông báo ngay khi hoàn tất!',
      );
    }
  }

  const fullText = lines.join('\n');
  if (fullText.length <= TELEGRAM_MAX_MESSAGE_LENGTH) {
    return fullText;
  }
  return `${fullText.slice(0, TELEGRAM_MAX_MESSAGE_LENGTH - 90)}\n\n<i>… Nội dung quá dài, vui lòng bấm "Mở trên Web" hoặc xem chi tiết đơn để xem đủ.</i>`;
}

/**
 * Gửi thông báo cập nhật đơn hàng (và mã hàng đã giải mã) sang Telegram cho khách hàng đã liên kết.
 */
export async function notifyCustomerOrderUpdate(
  env: Env,
  orderId: string,
  options?: { heading?: string; note?: string; nowMs?: number },
): Promise<boolean> {
  try {
    const config = await resolveTelegramBotConfig(env);
    if (!config) {
      return false;
    }

    const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?1')
      .bind(orderId)
      .first<OrderRow>();
    if (!order) {
      return false;
    }

    const subscriber = await getSubscriberByUserId(env.DB, order.user_id);
    if (!subscriber || subscriber.is_blocked === 1) {
      return false;
    }

    const detail = await toCustomerOrderDetail(env, order, options?.nowMs ?? Date.now());
    const text = formatDeliveredOrderTelegramHtml(detail, {
      heading: options?.heading ?? '📦 <b>CẬP NHẬT ĐƠN HÀNG</b>',
      note: options?.note,
    });
    const webUrl = buildHttpsAdminUrl(env.APP_ORIGIN, `/orders/${order.id}`);
    const replyMarkup = sanitizeInlineKeyboard([
      [
        { text: '📦 Chi tiết đơn', callback_data: `tg:ord:${order.id}` },
        { text: '🛍️ Mua tiếp', callback_data: 'tg:cats:0' },
      ],
      ...(webUrl ? [[{ text: '🌐 Mở trên Web', url: webUrl }]] : []),
    ]);

    const res = await sendTelegramMessage(config.botToken, subscriber.chat_id, text, {
      parseMode: 'HTML',
      replyMarkup,
    });
    if (isTelegramBlockedError(res)) {
      await markSubscriberBlocked(env.DB, subscriber.chat_id, options?.nowMs ?? Date.now());
    }
    return res.ok;
  } catch (error) {
    console.warn('Customer Telegram order notification failed', {
      orderId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/**
 * Gửi thông báo cộng tiền vào ví sang Telegram cho khách hàng đã liên kết.
 */
export async function notifyCustomerWalletCredit(
  env: Env,
  params: {
    userId: string;
    amountVnd: number;
    balanceAfterVnd: number;
    note?: string;
    nowMs?: number;
  },
): Promise<boolean> {
  try {
    const config = await resolveTelegramBotConfig(env);
    if (!config) {
      return false;
    }

    const subscriber = await getSubscriberByUserId(env.DB, params.userId);
    if (!subscriber || subscriber.is_blocked === 1) {
      return false;
    }

    const lines = [
      '💰 <b>ĐÃ CỘNG TIỀN VÀO VÍ</b>',
      '',
      `• <b>Số tiền cộng:</b> +<b>${escapeTelegramHtml(formatVnd(params.amountVnd))}</b>`,
      `• <b>Số dư hiện tại:</b> <b>${escapeTelegramHtml(formatVnd(params.balanceAfterVnd))}</b>`,
      ...(params.note?.trim() ? [`• <b>Nội dung:</b> ${escapeTelegramHtml(params.note.trim())}`] : []),
    ];
    const walletUrl = buildHttpsAdminUrl(env.APP_ORIGIN, '/wallet');
    const replyMarkup = sanitizeInlineKeyboard([
      [
        { text: '🛍️ Mua hàng ngay', callback_data: 'tg:cats:0' },
        { text: '💳 Xem ví', callback_data: 'tg:wal' },
      ],
      ...(walletUrl ? [[{ text: '🌐 Mở ví trên Web', url: walletUrl }]] : []),
    ]);

    const res = await sendTelegramMessage(config.botToken, subscriber.chat_id, lines.join('\n'), {
      parseMode: 'HTML',
      replyMarkup,
    });
    if (isTelegramBlockedError(res)) {
      await markSubscriberBlocked(env.DB, subscriber.chat_id, params.nowMs ?? Date.now());
    }
    return res.ok;
  } catch (error) {
    console.warn('Customer Telegram wallet notification failed', {
      userId: params.userId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
