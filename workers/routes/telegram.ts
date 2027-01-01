import { Hono } from 'hono';
import type { AppEnv, Env } from '../types.ts';
import { formatVnd } from '../lib/pricing.ts';
import { recordAuditLog } from '../services/audit.ts';
import {
  answerCallbackQuery,
  appendTelegramResultFooter,
  buildHttpsAdminUrl,
  buildTelegramAlertKeyboard,
  deriveTelegramWebhookSecret,
  editMessageReplyMarkup,
  editMessageText,
  escapeTelegramHtml,
  formatVietnamTime,
  resolveTelegramBotConfig,
  sendTelegramMessage,
  verifyTelegramWebhookSecret,
  type TelegramInlineButton,
} from '../services/notifications.ts';
import { fulfillOrder } from '../services/orders.ts';
import {
  countCoveredUnits,
  syncSupplierBalance,
  syncSupplierOffersForProduct,
} from '../services/suppliers.ts';
import { notifyCustomerOrderUpdate } from '../services/telegramBroadcast.ts';
import {
  handleTelegramShopCallback,
  handleTelegramShopMessage,
  type TelegramCallbackQueryPayload,
  type TelegramMessagePayload,
} from '../services/telegramShop.ts';
import { reconcileWallets } from '../services/wallet.ts';

export const telegramRoutes = new Hono<AppEnv>();

interface TelegramChatRef {
  id?: number | string;
  type?: string;
  username?: string;
}

interface TelegramUpdatePayload {
  message?: TelegramMessagePayload;
  callback_query?: TelegramCallbackQueryPayload;
}

interface ProductCallbackRow {
  id: string;
  name: string;
  cost_vnd: number;
  price_vnd: number;
  pending_cost_vnd: number | null;
  sale_status: string;
}

interface OrderCallbackRow {
  id: string;
  order_code: string;
  status: string;
  payment_status: string;
}

const SALE_STATUS_LABELS: Record<string, string> = {
  active: 'Đang bán',
  paused_price_anomaly: 'Tạm dừng (biến động giá)',
  paused_loss_risk: 'Tạm dừng (nguy cơ bán lỗ)',
  out_of_stock: 'Hết hàng',
  archived: 'Đã ẩn',
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending_payment: 'Chờ thanh toán',
  preparing: 'Đang xử lý',
  partial: 'Đã giao một phần',
  delivered: 'Đã giao đủ',
  cancelled: 'Đã hủy',
};

function isAuthorizedChat(configuredChatId: string, chat: TelegramChatRef | undefined): boolean {
  const expected = configuredChatId.trim();
  if (!expected || !chat || chat.id === undefined || chat.id === null) {
    return false;
  }
  if (String(chat.id) === expected) {
    return true;
  }
  if (expected.startsWith('@') && chat.username) {
    return `@${chat.username}`.toLowerCase() === expected.toLowerCase();
  }
  return false;
}

function buildActorLabel(from: NonNullable<TelegramUpdatePayload['callback_query']>['from']): string {
  if (!from) return 'Admin Telegram';
  if (from.username) return `@${from.username}`;
  const fullName = [from.first_name, from.last_name].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  return from.id !== undefined ? `id:${String(from.id)}` : 'Admin Telegram';
}

function buildFooterKeyboard(
  env: Env,
  actionLabel: string,
  actionPath: string,
  buttons?: TelegramInlineButton[][],
) {
  return buildTelegramAlertKeyboard({
    buttons,
    actionLabel,
    actionPath,
    appOrigin: env.APP_ORIGIN,
  }) ?? { inline_keyboard: [] };
}

async function applyResultFooter(
  botToken: string,
  chatId: string | number,
  messageId: number | undefined,
  originalText: string | undefined,
  footerHtml: string,
  replyMarkup: ReturnType<typeof buildFooterKeyboard>,
): Promise<void> {
  if (!messageId) return;
  if (originalText) {
    await editMessageText(
      botToken,
      chatId,
      messageId,
      appendTelegramResultFooter(originalText, footerHtml),
      { parseMode: 'HTML', replyMarkup },
    );
    return;
  }
  await editMessageReplyMarkup(botToken, chatId, messageId, replyMarkup);
}

async function countOrderWaitingUnits(db: D1Database, orderId: string): Promise<number> {
  const items = await db
    .prepare('SELECT id FROM order_items WHERE order_id = ?1')
    .bind(orderId)
    .all<{ id: string }>();
  let waitingUnits = 0;
  for (const item of items.results) {
    waitingUnits += (await countCoveredUnits(db, item.id)).inFlight;
  }
  return waitingUnits;
}

async function handlePriceApproval(
  env: Env,
  ctx: {
    botToken: string;
    chatId: string | number;
    messageId?: number;
    originalText?: string;
    callbackId: string;
    actorLabel: string;
    vnTime: string;
    productId: string;
    explicitPriceVnd: number | null;
    nowMs: number;
  },
): Promise<void> {
  const product = await env.DB.prepare(
    'SELECT id, name, cost_vnd, price_vnd, pending_cost_vnd, sale_status FROM products WHERE id = ?1',
  )
    .bind(ctx.productId)
    .first<ProductCallbackRow>();

  if (!product) {
    await answerCallbackQuery(ctx.botToken, ctx.callbackId, { text: '❌ Không tìm thấy sản phẩm.', showAlert: true });
    return;
  }

  const productsKeyboard = buildFooterKeyboard(env, 'Quản trị → Sản phẩm', '/admin/products');
  if (product.sale_status !== 'paused_price_anomaly' && product.sale_status !== 'paused_loss_risk') {
    const statusLabel = SALE_STATUS_LABELS[product.sale_status] ?? product.sale_status;
    await answerCallbackQuery(ctx.botToken, ctx.callbackId, {
      text: `ℹ️ Sản phẩm đã ở trạng thái "${statusLabel}".`,
    });
    await applyResultFooter(
      ctx.botToken,
      ctx.chatId,
      ctx.messageId,
      ctx.originalText,
      `ℹ️ <b>Trạng thái hiện tại:</b> ${escapeTelegramHtml(statusLabel)} (${escapeTelegramHtml(ctx.actorLabel)} · ${ctx.vnTime})`,
      productsKeyboard,
    );
    return;
  }

  const targetPrice = ctx.explicitPriceVnd ?? product.price_vnd;
  if (!Number.isInteger(targetPrice) || targetPrice < 0 || targetPrice > 100_000_000) {
    await answerCallbackQuery(ctx.botToken, ctx.callbackId, {
      text: '⚠️ Mức giá duyệt không hợp lệ. Vui lòng kiểm tra trên trang Sản phẩm.',
      showAlert: true,
    });
    return;
  }

  const nextCost = product.pending_cost_vnd ?? product.cost_vnd;
  if (targetPrice < nextCost) {
    await answerCallbackQuery(ctx.botToken, ctx.callbackId, {
      text: `⚠️ Giá vốn hiện tại (${formatVnd(nextCost)}) đã cao hơn mức duyệt (${formatVnd(targetPrice)}). Vui lòng kiểm tra trên trang Sản phẩm.`,
      showAlert: true,
    });
    return;
  }

  await env.DB.prepare(
    `UPDATE products
     SET cost_vnd = ?1,
         price_vnd = ?2,
         pending_cost_vnd = NULL,
         sale_status = 'active',
         pause_reason = NULL,
         updated_at = ?3
     WHERE id = ?4`,
  )
    .bind(nextCost, targetPrice, ctx.nowMs, product.id)
    .run();

  await recordAuditLog(env.DB, {
    actorId: null,
    actorRole: 'admin',
    action: 'product_price_approved',
    entityType: 'product',
    entityId: product.id,
    metadata: {
      nextCost,
      nextPrice: targetPrice,
      source: 'telegram',
      telegramActor: ctx.actorLabel,
    },
    nowMs: ctx.nowMs,
  });

  await answerCallbackQuery(ctx.botToken, ctx.callbackId, {
    text: `✅ Đã duyệt giá ${formatVnd(targetPrice)} và mở bán lại!`,
  });
  await applyResultFooter(
    ctx.botToken,
    ctx.chatId,
    ctx.messageId,
    ctx.originalText,
    `✅ <b>Đã duyệt &amp; mở bán lại</b>\n• Giá vốn: ${escapeTelegramHtml(formatVnd(nextCost))} · Giá bán: <b>${escapeTelegramHtml(formatVnd(targetPrice))}</b>\n• Người duyệt: ${escapeTelegramHtml(ctx.actorLabel)} (${ctx.vnTime})`,
    productsKeyboard,
  );
}

/**
 * Webhook nhận cả tin nhắn mua hàng của khách (chat riêng) và thao tác bấm nút (shop `tg:*` + duyệt nhanh quản trị).
 */
telegramRoutes.post('/webhook', async (c) => {
  const config = await resolveTelegramBotConfig(c.env);
  if (!config) {
    return c.json({ error: 'Telegram bot is not configured' }, 401);
  }

  const expectedSecret = deriveTelegramWebhookSecret(c.env, config.botToken);
  const providedSecret = c.req.header('X-Telegram-Bot-Api-Secret-Token') ?? null;
  if (!verifyTelegramWebhookSecret(expectedSecret, providedSecret)) {
    return c.json({ error: 'Invalid webhook secret' }, 401);
  }

  const update = (await c.req.json().catch(() => null)) as TelegramUpdatePayload | null;
  if (!update) {
    return c.json({ ok: true, ignored: true });
  }

  const nowMs = Date.now();
  if (update.message) {
    const chat = update.message.chat;
    if (!chat || chat.id === undefined || chat.type !== 'private') {
      return c.json({ ok: true, ignored: true });
    }
    if (!config.shopEnabled) {
      const webUrl = buildHttpsAdminUrl(c.env.APP_ORIGIN, '/');
      await sendTelegramMessage(
        config.botToken,
        String(chat.id),
        '⏸️ Cửa hàng Telegram hiện đang tạm đóng bảo trì. Vui lòng đặt hàng trực tiếp trên website.',
        webUrl
          ? { replyMarkup: { inline_keyboard: [[{ text: '🌐 Mở Website', url: webUrl }]] } }
          : undefined,
      );
      return c.json({ ok: true, shopDisabled: true });
    }
    try {
      await handleTelegramShopMessage(c.env, config.botToken, update.message, nowMs);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('Telegram shop message handler failed', { error: detail });
    }
    return c.json({ ok: true });
  }

  const query = update.callback_query;
  if (!query || !query.id) {
    return c.json({ ok: true, ignored: true });
  }

  const callbackId = query.id;
  const message = query.message;
  const data = (query.data ?? '').trim();

  if (data.startsWith('tg:')) {
    if (!config.shopEnabled) {
      await answerCallbackQuery(config.botToken, callbackId, {
        text: '⏸️ Cửa hàng Telegram hiện đang tạm đóng. Vui lòng đặt hàng trên website.',
        showAlert: true,
      });
      return c.json({ ok: true, shopDisabled: true });
    }
    try {
      await handleTelegramShopCallback(c.env, config.botToken, query, nowMs);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('Telegram shop callback failed', { data, error: detail });
      await answerCallbackQuery(config.botToken, callbackId, {
        text: '⚠️ Không xử lý được thao tác lúc này. Vui lòng thử lại.',
        showAlert: true,
      });
    }
    return c.json({ ok: true });
  }

  if (!config.alertsEnabled || !isAuthorizedChat(config.adminChatId, message?.chat)) {
    await answerCallbackQuery(config.botToken, callbackId, {
      text: '⛔ Kênh chat này không có quyền thực hiện thao tác.',
      showAlert: true,
    });
    return c.json({ ok: true, rejected: true });
  }

  const chatId = message!.chat!.id!;
  const messageId = message?.message_id;
  const originalText = message?.text;
  const actorLabel = buildActorLabel(query.from);
  const vnTime = formatVietnamTime(nowMs);

  try {
    if (data === 'test:ok') {
      await answerCallbackQuery(config.botToken, callbackId, {
        text: '✅ Duyệt nhanh qua Telegram hoạt động tốt!',
      });
      await applyResultFooter(
        config.botToken,
        chatId,
        messageId,
        originalText,
        `✅ <b>Đã bấm thử thành công</b> (${escapeTelegramHtml(actorLabel)} · ${vnTime})`,
        buildFooterKeyboard(c.env, 'Quản trị → Cài đặt', '/admin/settings'),
      );
      return c.json({ ok: true });
    }

    if (data.startsWith('pa:')) {
      const rest = data.slice(3);
      const sep = rest.lastIndexOf(':');
      const productId = sep > 0 ? rest.slice(0, sep) : '';
      const rawPrice = sep > 0 ? rest.slice(sep + 1) : '';
      const explicitPriceVnd = /^\d+$/.test(rawPrice) ? Number(rawPrice) : -1;
      await handlePriceApproval(c.env, {
        botToken: config.botToken,
        chatId,
        messageId,
        originalText,
        callbackId,
        actorLabel,
        vnTime,
        productId,
        explicitPriceVnd,
        nowMs,
      });
      return c.json({ ok: true });
    }

    if (data.startsWith('pk:')) {
      await handlePriceApproval(c.env, {
        botToken: config.botToken,
        chatId,
        messageId,
        originalText,
        callbackId,
        actorLabel,
        vnTime,
        productId: data.slice(3),
        explicitPriceVnd: null,
        nowMs,
      });
      return c.json({ ok: true });
    }

    if (data.startsWith('po:')) {
      const productId = data.slice(3);
      const product = await c.env.DB.prepare(
        'SELECT id, sale_status FROM products WHERE id = ?1',
      )
        .bind(productId)
        .first<{ id: string; sale_status: string }>();

      if (!product) {
        await answerCallbackQuery(config.botToken, callbackId, {
          text: '❌ Không tìm thấy sản phẩm.',
          showAlert: true,
        });
        return c.json({ ok: true });
      }

      const productsKeyboard = buildFooterKeyboard(c.env, 'Quản trị → Sản phẩm', '/admin/products');
      if (product.sale_status === 'out_of_stock' || product.sale_status === 'archived') {
        const statusLabel = SALE_STATUS_LABELS[product.sale_status] ?? product.sale_status;
        await answerCallbackQuery(config.botToken, callbackId, {
          text: `ℹ️ Sản phẩm đã ở trạng thái "${statusLabel}".`,
        });
        await applyResultFooter(
          config.botToken,
          chatId,
          messageId,
          originalText,
          `ℹ️ <b>Trạng thái hiện tại:</b> ${escapeTelegramHtml(statusLabel)} (${escapeTelegramHtml(actorLabel)} · ${vnTime})`,
          productsKeyboard,
        );
        return c.json({ ok: true });
      }

      await c.env.DB.prepare(
        `UPDATE products
         SET sale_status = 'out_of_stock',
             pending_cost_vnd = NULL,
             pause_reason = NULL,
             updated_at = ?1
         WHERE id = ?2`,
      )
        .bind(nowMs, product.id)
        .run();

      await recordAuditLog(c.env.DB, {
        actorId: null,
        actorRole: 'admin',
        action: 'product_status_updated',
        entityType: 'product',
        entityId: product.id,
        metadata: {
          saleStatus: 'out_of_stock',
          source: 'telegram',
          telegramActor: actorLabel,
        },
        nowMs,
      });

      await answerCallbackQuery(config.botToken, callbackId, {
        text: '⏸️ Đã chuyển sang Hết hàng (tắt tự mở bán).',
      });
      await applyResultFooter(
        config.botToken,
        chatId,
        messageId,
        originalText,
        `⏸️ <b>Đã chuyển sang Hết hàng thủ công</b> (${escapeTelegramHtml(actorLabel)} · ${vnTime})`,
        productsKeyboard,
      );
      return c.json({ ok: true });
    }

    if (data.startsWith('or:') || data.startsWith('oc:') || data.startsWith('ox:')) {
      const action = data.slice(0, 2);
      const orderId = data.slice(3);
      const order = await c.env.DB.prepare(
        'SELECT id, order_code, status, payment_status FROM orders WHERE id = ?1',
      )
        .bind(orderId)
        .first<OrderCallbackRow>();

      if (!order) {
        await answerCallbackQuery(config.botToken, callbackId, {
          text: '❌ Không tìm thấy đơn hàng.',
          showAlert: true,
        });
        return c.json({ ok: true });
      }

      const ordersKeyboard = buildFooterKeyboard(c.env, 'Quản trị → Đơn hàng', '/admin/orders');
      if (order.status === 'delivered') {
        await answerCallbackQuery(config.botToken, callbackId, {
          text: `ℹ️ Đơn ${order.order_code} đã giao đủ.`,
        });
        await applyResultFooter(
          config.botToken,
          chatId,
          messageId,
          originalText,
          `✅ <b>Đơn hàng đã giao đủ</b> (${escapeTelegramHtml(actorLabel)} · ${vnTime})`,
          ordersKeyboard,
        );
        return c.json({ ok: true });
      }

      if (order.payment_status !== 'paid') {
        await answerCallbackQuery(config.botToken, callbackId, {
          text: `⚠️ Đơn ${order.order_code} chưa thanh toán.`,
          showAlert: true,
        });
        return c.json({ ok: true });
      }

      if (action === 'oc') {
        if (messageId) {
          await editMessageReplyMarkup(
            config.botToken,
            chatId,
            messageId,
            buildFooterKeyboard(c.env, 'Quản trị → Đơn hàng', '/admin/orders', [
              [{ text: '⚠️ Xác nhận đã check NCC · Giao lại', callback_data: `ox:${order.id}` }],
              [{ text: '❌ Hủy', callback_data: 'cx' }],
            ]),
          );
        }
        await answerCallbackQuery(config.botToken, callbackId, {
          text: '⚠️ Hãy chắc chắn NCC chưa bán đơn này trước khi bấm Xác nhận.',
        });
        return c.json({ ok: true });
      }

      if (action === 'or') {
        const unverified = await c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM supplier_purchases WHERE order_id = ?1 AND status = 'escalated_ticket'`,
        )
          .bind(order.id)
          .first<{ cnt: number }>();
        if ((unverified?.cnt ?? 0) > 0) {
          if (messageId) {
            await editMessageReplyMarkup(
              config.botToken,
              chatId,
              messageId,
              buildFooterKeyboard(c.env, 'Quản trị → Đơn hàng', '/admin/orders', [
                [{ text: '🔄 Đã check NCC · Giao lại', callback_data: `oc:${order.id}` }],
              ]),
            );
          }
          await answerCallbackQuery(config.botToken, callbackId, {
            text: '⚠️ Đơn có giao dịch NCC cần xác minh. Hãy kiểm tra trên trang NCC rồi dùng nút xác nhận 2 bước.',
            showAlert: true,
          });
          return c.json({ ok: true });
        }
      }

      const nextStatus = await fulfillOrder(c.env, order.id);
      const waitingUnits = await countOrderWaitingUnits(c.env.DB, order.id);
      if (nextStatus === 'delivered' || nextStatus === 'partial') {
        const notifyTask = notifyCustomerOrderUpdate(c.env, order.id, {
          heading: '📦 <b>CẬP NHẬT GIAO HÀNG ĐƠN HÀNG</b>',
          nowMs,
        });
        try {
          c.executionCtx.waitUntil(notifyTask);
        } catch {
          void notifyTask;
        }
      }
      await recordAuditLog(c.env.DB, {
        actorId: null,
        actorRole: 'admin',
        action: action === 'ox' ? 'order_retry_fulfillment_confirmed' : 'order_retry_fulfillment',
        entityType: 'order',
        entityId: order.id,
        metadata: {
          orderCode: order.order_code,
          status: nextStatus,
          waitingUnits,
          source: 'telegram',
          telegramActor: actorLabel,
        },
        nowMs,
      });

      const statusLabel = ORDER_STATUS_LABELS[nextStatus] ?? nextStatus;
      const waitingNote = waitingUnits > 0 ? ` · Đang chờ NCC: ${waitingUnits}` : '';
      await answerCallbackQuery(config.botToken, callbackId, {
        text: `🔄 ${order.order_code}: ${statusLabel}${waitingNote}`,
      });

      const nextButtons =
        action === 'or' && nextStatus !== 'delivered'
          ? [[{ text: '🔄 Thử giao lại đơn', callback_data: `or:${order.id}` }]]
          : undefined;
      await applyResultFooter(
        config.botToken,
        chatId,
        messageId,
        originalText,
        `🔄 <b>Đã thử giao lại:</b> ${escapeTelegramHtml(statusLabel)}${escapeTelegramHtml(waitingNote)} (${escapeTelegramHtml(actorLabel)} · ${vnTime})`,
        buildFooterKeyboard(c.env, 'Quản trị → Đơn hàng', '/admin/orders', nextButtons),
      );
      return c.json({ ok: true });
    }

    if (data === 'cx') {
      await answerCallbackQuery(config.botToken, callbackId, { text: 'Đã hủy thao tác.' });
      if (messageId) {
        await editMessageReplyMarkup(
          config.botToken,
          chatId,
          messageId,
          buildFooterKeyboard(c.env, 'Quản trị → Đơn hàng', '/admin/orders'),
        );
      }
      return c.json({ ok: true });
    }

    if (data.startsWith('ps:')) {
      const productId = data.slice(3);
      const syncResult = await syncSupplierOffersForProduct(c.env, productId, nowMs);
      if (!syncResult) {
        await answerCallbackQuery(config.botToken, callbackId, {
          text: '❌ Không tìm thấy sản phẩm.',
          showAlert: true,
        });
        return c.json({ ok: true });
      }
      let summaryText = 'Đã đồng bộ xong nguồn NCC.';
      if (syncResult.restocked) {
        summaryText = 'Đã có hàng lại và tự động mở bán!';
      } else if (syncResult.saleStatus === 'paused_price_anomaly' || syncResult.saleStatus === 'paused_loss_risk') {
        summaryText = 'Phát hiện biến động giá mới, cần duyệt lại.';
      } else if (syncResult.availableOffers === 0) {
        summaryText = 'Các nguồn NCC vẫn đang hết hàng.';
      }
      await answerCallbackQuery(config.botToken, callbackId, { text: `🔄 ${summaryText}` });
      await applyResultFooter(
        config.botToken,
        chatId,
        messageId,
        originalText,
        `🔄 <b>Đồng bộ NCC:</b> ${escapeTelegramHtml(summaryText)} (${escapeTelegramHtml(actorLabel)} · ${vnTime})`,
        buildFooterKeyboard(c.env, 'Quản trị → Sản phẩm', '/admin/products'),
      );
      return c.json({ ok: true });
    }

    if (data.startsWith('sb:')) {
      const supplierId = data.slice(3);
      const result = await syncSupplierBalance(c.env, supplierId, nowMs);
      if (!result) {
        await answerCallbackQuery(config.botToken, callbackId, {
          text: '❌ Không tìm thấy nhà cung cấp.',
          showAlert: true,
        });
        return c.json({ ok: true });
      }
      const balanceText = result.item.ok
        ? `Số dư mới: ${formatVnd(result.item.balanceVnd)}`
        : `Không đồng bộ được: ${result.item.error ?? 'lỗi kết nối'}`;
      await answerCallbackQuery(config.botToken, callbackId, { text: `🔄 ${balanceText}` });
      await applyResultFooter(
        config.botToken,
        chatId,
        messageId,
        originalText,
        `🔄 <b>${escapeTelegramHtml(balanceText)}</b> (${escapeTelegramHtml(actorLabel)} · ${vnTime})`,
        buildFooterKeyboard(c.env, 'Quản trị → Nhà cung cấp', '/admin/suppliers', [
          [{ text: '🔄 Kiểm tra lại số dư', callback_data: `sb:${supplierId}` }],
        ]),
      );
      return c.json({ ok: true });
    }

    if (data === 'fr') {
      const report = await reconcileWallets(c.env.DB);
      const footer = report.ok
        ? `✅ <b>Số dư ví và sổ cái đã khớp hoàn toàn!</b> (${escapeTelegramHtml(actorLabel)} · ${vnTime})`
        : `⚠️ <b>Còn ${report.mismatches.length} tài khoản lệch · ${report.negativeWallets} ví âm</b> (${escapeTelegramHtml(actorLabel)} · ${vnTime})`;
      const popup = report.ok
        ? '✅ Số dư ví và sổ cái đã khớp!'
        : `⚠️ Còn ${report.mismatches.length} lệch · ${report.negativeWallets} ví âm`;
      await answerCallbackQuery(config.botToken, callbackId, { text: popup });
      await applyResultFooter(
        config.botToken,
        chatId,
        messageId,
        originalText,
        footer,
        buildFooterKeyboard(c.env, 'Quản trị → Đối soát ví', '/admin/finance', [
          [{ text: '🔄 Chạy đối soát lại', callback_data: 'fr' }],
        ]),
      );
      return c.json({ ok: true });
    }

    await answerCallbackQuery(config.botToken, callbackId, {
      text: '⚠️ Thao tác không được hỗ trợ.',
    });
    return c.json({ ok: true, unknownAction: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('Telegram webhook action failed', { data, error: detail });
    await answerCallbackQuery(config.botToken, callbackId, {
      text: `❌ Không xử lý được: ${detail.slice(0, 120)}`,
      showAlert: true,
    });
    return c.json({ ok: true, error: 'Action failed' });
  }
});
