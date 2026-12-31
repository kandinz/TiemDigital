import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../workers/index.ts';
import { evaluatePriceUpdate, formatVnd } from '../workers/lib/pricing.ts';
import { setEncryptedSetting, setSetting } from '../workers/lib/settings.ts';
import {
  TELEGRAM_WEBHOOK_STATE_KEY,
  deriveTelegramWebhookSecret,
  detectTelegramChats,
  ensureTelegramWebhook,
  escapeTelegramHtml,
  formatTelegramAlert,
  sanitizeInlineKeyboard,
  sendAdminTelegramAlert,
  sendTelegramMessage,
  sendTelegramPhoto,
  setAlertTransport,
} from '../workers/services/notifications.ts';
import { registerSupplierAdapter } from '../workers/suppliers/registry.ts';
import { syncActiveSupplierPrices } from '../workers/services/suppliers.ts';
import { createOrder } from '../workers/services/orders.ts';
import { creditWalletAtomic } from '../workers/services/wallet.ts';
import { createTestContext, type TestContext } from './helpers/testEnv.ts';

const BOT_TOKEN = '987654321:TESTTOKEN_abcdefghijklmnopqrstuv';
const ADMIN_CHAT_ID = '-100111222333';

async function configureTelegram(ctx: TestContext, opts?: { appOrigin?: string }) {
  if (opts?.appOrigin) {
    ctx.env.APP_ORIGIN = opts.appOrigin;
  }
  await setSetting(ctx.env.DB, 'alerts.telegram_enabled', true);
  await setEncryptedSetting(ctx.env.DB, 'alerts.telegram_bot_token', BOT_TOKEN, ctx.env.DELIVERY_KEY);
  await setSetting(ctx.env.DB, 'alerts.telegram_chat_id', ADMIN_CHAT_ID);
}

function mockTelegramApi(
  calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }>,
  handler?: (method: string, body: Record<string, unknown> | null) => Response | null,
) {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const match = /\/bot[^/]+\/([^?]+)/.exec(url);
    const method = match?.[1] ?? url;
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    calls.push({ method, url, body });
    if (handler) {
      const custom = handler(method, body);
      if (custom) return custom;
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

function sendWebhook(
  ctx: TestContext,
  body: Record<string, unknown>,
  secret?: string | null,
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token =
    secret === undefined ? deriveTelegramWebhookSecret(ctx.env, BOT_TOKEN) : secret;
  if (token !== null) {
    headers['X-Telegram-Bot-Api-Secret-Token'] = token;
  }
  return app.fetch(
    new Request('http://localhost:8787/api/telegram/webhook', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
    ctx.env,
  );
}

function callbackUpdate(data: string, opts?: { chatId?: string; messageText?: string }) {
  return {
    update_id: 1,
    callback_query: {
      id: 'cbq_test_1',
      data,
      from: { id: 42, username: 'owner_admin', first_name: 'Owner' },
      message: {
        message_id: 77,
        text: opts?.messageText ?? '⚠️ TẠM NGỪNG BÁN · GIÁ VỐN BIẾN ĐỘNG\n\n• Sản phẩm: MUSE AI',
        chat: { id: Number(opts?.chatId ?? ADMIN_CHAT_ID), type: 'supergroup' },
      },
    },
  };
}

describe('Telegram Vietnamese formatting & inline approvals', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setAlertTransport(null);
  });

  it('formats VND deterministically and escapes Telegram HTML safely', () => {
    expect(formatVnd(0)).toBe('0₫');
    expect(formatVnd(999)).toBe('999₫');
    expect(formatVnd(3119)).toBe('3.119₫');
    expect(formatVnd(100_000)).toBe('100.000₫');
    expect(formatVnd(-5000)).toBe('-5.000₫');

    expect(escapeTelegramHtml('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;');

    const httpsText = formatTelegramAlert({
      icon: '⚠️',
      title: 'TIÊU ĐỀ <TEST>',
      fields: [
        { label: 'Sản phẩm', value: 'MUSE & AI' },
        { label: 'Mã SP', value: 'prod_123', code: true },
        { label: 'Trống', value: '   ' },
        { label: 'Dài', value: 'x'.repeat(600) },
      ],
      action: 'Mở kiểm tra',
      actionLabel: 'Quản trị → Sản phẩm',
      actionPath: '/admin/products',
      appOrigin: 'https://tiemdigital.pages.dev',
    });
    expect(httpsText).toContain('⚠️ <b>TIÊU ĐỀ &lt;TEST&gt;</b>');
    expect(httpsText).toContain('• <b>Sản phẩm:</b> MUSE &amp; AI');
    expect(httpsText).toContain('• <b>Mã SP:</b> <code>prod_123</code>');
    expect(httpsText).not.toContain('Trống');
    expect(httpsText).toContain('…');
    expect(httpsText).toContain(
      '<a href="https://tiemdigital.pages.dev/admin/products">Quản trị → Sản phẩm</a>',
    );

    const httpText = formatTelegramAlert({
      icon: '⚠️',
      title: 'LOCAL',
      action: 'Mở kiểm tra',
      actionLabel: 'Quản trị → Sản phẩm',
      actionPath: '/admin/products',
      appOrigin: 'http://localhost:8787',
    });
    expect(httpText).not.toContain('<a href=');
    expect(httpText).toContain('<b>Quản trị → Sản phẩm</b>');

    const kb = sanitizeInlineKeyboard([
      [
        { text: 'OK', callback_data: 'ok' },
        { text: 'Too Long', callback_data: 'x'.repeat(65) },
        { text: 'HTTP URL', url: 'http://localhost:8787/admin' },
        { text: 'HTTPS URL', url: 'https://tiemdigital.pages.dev/admin' },
      ],
    ]);
    expect(kb?.inline_keyboard).toEqual([
      [
        { text: 'OK', callback_data: 'ok' },
        { text: 'HTTPS URL', url: 'https://tiemdigital.pages.dev/admin' },
      ],
    ]);
  });

  it('sends HTML with reply_markup and falls back to plain text on HTTP 400 parse error', async () => {
    const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
    let attempt = 0;
    mockTelegramApi(calls, (method) => {
      if (method === 'sendMessage') {
        attempt += 1;
        if (attempt === 1) {
          return new Response(
            JSON.stringify({ ok: false, description: "Bad Request: can't parse entities" }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }
      return null;
    });

    const res = await sendTelegramMessage(BOT_TOKEN, ADMIN_CHAT_ID, '<b>Xin chào</b> &amp; test', {
      parseMode: 'HTML',
      replyMarkup: { inline_keyboard: [[{ text: 'Duyệt', callback_data: 'test:ok' }]] },
    });
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0].body?.parse_mode).toBe('HTML');
    expect(calls[1].body?.parse_mode).toBeUndefined();
    expect(calls[1].body?.text).toBe('Xin chào & test');
    expect(calls[1].body?.reply_markup).toBeTruthy();
  });

  it('supports multiline formatting and custom maxLength while keeping default 500-char limit', () => {
    const longText = `Dòng 1 <tag>\r\nDòng 2 & "${'a'.repeat(650)}"`;
    const formatted = formatTelegramAlert({
      icon: '🎫',
      title: 'TICKET TEST',
      fields: [
        { label: 'Mặc định', value: 'y'.repeat(600) },
        { label: 'Mô tả lỗi', value: longText, maxLength: 1000, multiline: true },
        { label: 'Một dòng', value: 'Giá trị đơn', multiline: true },
      ],
    });

    expect(formatted).toContain(`• <b>Mặc định:</b> ${'y'.repeat(499)}…`);
    expect(formatted).toContain(
      `• <b>Mô tả lỗi:</b>\nDòng 1 &lt;tag&gt;\nDòng 2 &amp; &quot;${'a'.repeat(650)}&quot;`,
    );
    expect(formatted).toContain('• <b>Một dòng:</b> Giá trị đơn');
  });

  it('sends photo alerts with HTML fallback and sendDocument fallback on non-parse HTTP 400', async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer;
    const calls: Array<{ method: string; formData: FormData }> = [];

    const mockFormFetch = (
      handler?: (method: string, attempt: number) => Response | null,
    ) => {
      let attempt = 0;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        attempt += 1;
        const url = String(input);
        const match = /\/bot[^/]+\/([^?]+)/.exec(url);
        const method = match?.[1] ?? url;
        calls.push({ method, formData: init?.body as FormData });
        if (handler) {
          const custom = handler(method, attempt);
          if (custom) return custom;
        }
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;
    };

    // 1. Happy path via sendPhoto
    calls.length = 0;
    mockFormFetch();
    const okRes = await sendTelegramPhoto(BOT_TOKEN, ADMIN_CHAT_ID, pngBytes, {
      caption: '<b>Ảnh</b> bằng chứng',
      parseMode: 'HTML',
      fileName: 'proof.png',
      contentType: 'image/png',
      replyMarkup: { inline_keyboard: [[{ text: 'Mở', url: 'https://tiemdigital.pages.dev/admin/tickets' }]] },
    });
    expect(okRes.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('sendPhoto');
    expect(calls[0].formData.get('chat_id')).toBe(ADMIN_CHAT_ID);
    expect(calls[0].formData.get('caption')).toBe('<b>Ảnh</b> bằng chứng');
    expect(calls[0].formData.get('parse_mode')).toBe('HTML');
    expect(calls[0].formData.get('photo')).toBeTruthy();
    expect(calls[0].formData.get('reply_markup')).toContain('Mở');

    // 2. HTML parse error falls back to plain-caption sendPhoto
    calls.length = 0;
    mockFormFetch((_method, attempt) => {
      if (attempt === 1) {
        return new Response(
          JSON.stringify({ ok: false, description: "Bad Request: can't parse entities" }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return null;
    });
    const parseFallback = await sendTelegramPhoto(BOT_TOKEN, ADMIN_CHAT_ID, pngBytes, {
      caption: '<b>Ảnh</b> &amp; test',
      parseMode: 'HTML',
      fileName: 'proof.png',
      contentType: 'image/png',
    });
    expect(parseFallback.ok).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['sendPhoto', 'sendPhoto']);
    expect(calls[1].formData.get('parse_mode')).toBeNull();
    expect(calls[1].formData.get('caption')).toBe('Ảnh & test');

    // 3. Non-parse HTTP 400 falls back to sendDocument
    calls.length = 0;
    mockFormFetch((method) => {
      if (method === 'sendPhoto') {
        return new Response(
          JSON.stringify({ ok: false, description: 'Bad Request: IMAGE_PROCESS_FAILED' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return null;
    });
    const docFallback = await sendTelegramPhoto(BOT_TOKEN, ADMIN_CHAT_ID, pngBytes, {
      caption: '<b>Ảnh</b> webp',
      parseMode: 'HTML',
      fileName: 'proof.webp',
      contentType: 'image/webp',
      replyMarkup: { inline_keyboard: [[{ text: 'Mở', url: 'https://tiemdigital.pages.dev/admin/tickets' }]] },
    });
    expect(docFallback.ok).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['sendPhoto', 'sendDocument']);
    expect(calls[1].formData.get('document')).toBeTruthy();
    expect(calls[1].formData.get('parse_mode')).toBe('HTML');
    expect(calls[1].formData.get('reply_markup')).toContain('Mở');
  });

  it('recovers from HTTP 409 webhook conflict during detectTelegramChats', async () => {
    const ctx = createTestContext();
    await setSetting(ctx.env.DB, TELEGRAM_WEBHOOK_STATE_KEY, {
      url: 'https://tiemdigital.pages.dev/api/telegram/webhook',
      tokenHash: 'abc',
    });

    const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
    let updatesCalls = 0;
    mockTelegramApi(calls, (method) => {
      if (method === 'getUpdates') {
        updatesCalls += 1;
        if (updatesCalls === 1) {
          return new Response(
            JSON.stringify({
              ok: false,
              description: "Conflict: can't use getUpdates method while webhook is active",
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            result: [{ message: { chat: { id: -100111222333, type: 'supergroup', title: 'Admin' } } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return null;
    });

    const result = await detectTelegramChats(BOT_TOKEN, ctx.env);
    expect(result.ok).toBe(true);
    expect(result.chats).toEqual([{ id: '-100111222333', type: 'supergroup', title: 'Admin' }]);
    expect(calls.map((c) => c.method)).toEqual(['getUpdates', 'deleteWebhook', 'getUpdates']);

    const cached = await ctx.env.DB.prepare('SELECT key FROM system_settings WHERE key = ?1')
      .bind(TELEGRAM_WEBHOOK_STATE_KEY)
      .first();
    expect(cached).toBeNull();
  });

  it('returns readable Vietnamese pauseReason strings from evaluatePriceUpdate', () => {
    const up = evaluatePriceUpdate({
      pricingMode: 'auto_margin',
      currentCostVnd: 999,
      newCostVnd: 3119,
      currentPriceVnd: 2000,
      effectiveMarginPct: 15,
    });
    expect(up.pauseReason).toBe('Giá vốn NCC tăng 212% (999₫ → 3.119₫), chờ admin xác nhận');

    const down = evaluatePriceUpdate({
      pricingMode: 'auto_margin',
      currentCostVnd: 100_000,
      newCostVnd: 50_000,
      currentPriceVnd: 120_000,
      effectiveMarginPct: 15,
    });
    expect(down.pauseReason).toBe('Giá vốn NCC giảm 50% (100.000₫ → 50.000₫), chờ admin xác nhận');

    const loss = evaluatePriceUpdate({
      pricingMode: 'fixed',
      currentCostVnd: 90_000,
      newCostVnd: 110_000,
      currentPriceVnd: 100_000,
      effectiveMarginPct: 15,
    });
    expect(loss.pauseReason).toBe('Giá vốn NCC (110.000₫) vượt giá bán cố định (100.000₫)');

    const cap = evaluatePriceUpdate({
      pricingMode: 'auto_margin',
      currentCostVnd: 0,
      newCostVnd: 95_000_000,
      currentPriceVnd: 0,
      effectiveMarginPct: 20,
    });
    expect(cap.pauseReason).toBe('Giá bán tự tính (114.000.000₫) vượt ngưỡng an toàn (100.000.000₫)');
  });

  it('emits Vietnamese HTML alert with inline approve buttons on >30% cost spike', async () => {
    const ctx = createTestContext();
    const captured: Array<{ msg: string; ctx?: Record<string, unknown> }> = [];
    setAlertTransport(async (msg, context) => {
      captured.push({ msg, ctx: context });
    });

    await ctx.env.DB.prepare(
      `UPDATE products SET cost_vnd = 999, price_vnd = 2000, pricing_mode = 'auto_margin', margin_pct = 15, sale_status = 'active', pause_reason = NULL WHERE id = 'prod_capcut_pro'`,
    ).run();
    await ctx.seedSupplier({ id: 'sup_price', code: 'muse_sup', adapterKey: 'mock_spike' });
    await ctx.seedOffer({
      id: 'off_spike',
      productId: 'prod_capcut_pro',
      supplierId: 'sup_price',
      externalProductId: 'sku1',
      priority: 1,
      costVnd: 999,
    });

    registerSupplierAdapter({
      adapterKey: 'mock_spike',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 3119, stockCount: 10, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'unused' };
      },
    });

    await syncActiveSupplierPrices(ctx.env, 1_000_000);
    expect(captured).toHaveLength(1);
    expect(captured[0].msg).toContain('TẠM NGỪNG BÁN · GIÁ VỐN BIẾN ĐỘNG');
    expect(captured[0].msg).toContain('999₫');
    expect(captured[0].msg).toContain('3.119₫');
    expect(captured[0].msg).toContain('tăng 212%');
    expect(captured[0].msg).not.toContain('[PRICING]');
    expect(captured[0].msg).not.toContain('auto-paused');

    const markup = captured[0].ctx?.replyMarkup as {
      inline_keyboard: Array<Array<{ text: string; callback_data?: string }>>;
    };
    expect(markup.inline_keyboard[0][0]).toEqual({
      text: '✅ Duyệt & bán 4.000₫',
      callback_data: 'pa:prod_capcut_pro:4000',
    });
    expect(markup.inline_keyboard[1][0]).toEqual({
      text: '⏸️ Chuyển hết hàng',
      callback_data: 'po:prod_capcut_pro',
    });
  });

  it('auto-registers Telegram webhook once for HTTPS origin and caches state', async () => {
    const ctx = createTestContext();
    await configureTelegram(ctx, { appOrigin: 'https://tiemdigital.pages.dev' });
    setAlertTransport(null);

    const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
    mockTelegramApi(calls);

    await sendAdminTelegramAlert(ctx.env, '<b>Test</b>', undefined, {
      parseMode: 'HTML',
      replyMarkup: { inline_keyboard: [[{ text: 'OK', callback_data: 'test:ok' }]] },
    });
    await sendAdminTelegramAlert(ctx.env, '<b>Test 2</b>', undefined, {
      parseMode: 'HTML',
      replyMarkup: { inline_keyboard: [[{ text: 'OK', callback_data: 'test:ok' }]] },
    });

    expect(calls.filter((c) => c.method === 'setWebhook')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(2);
    const setHook = calls.find((c) => c.method === 'setWebhook')!;
    expect(setHook.body?.url).toBe('https://tiemdigital.pages.dev/api/telegram/webhook');
    expect(setHook.body?.secret_token).toBe(deriveTelegramWebhookSecret(ctx.env, BOT_TOKEN));

    const forced = await ensureTelegramWebhook(ctx.env, BOT_TOKEN, true);
    expect(forced.ok).toBe(true);
    expect(calls.filter((c) => c.method === 'setWebhook')).toHaveLength(2);
  });

  it('handles webhook auth, chat check, price approvals, out-of-stock, reconciliation, and test button', async () => {
    const ctx = createTestContext();
    await configureTelegram(ctx, { appOrigin: 'https://tiemdigital.pages.dev' });
    const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
    mockTelegramApi(calls);

    // 1. Sai/thiếu secret -> 401
    expect((await sendWebhook(ctx, callbackUpdate('test:ok'), null)).status).toBe(401);
    expect((await sendWebhook(ctx, callbackUpdate('test:ok'), 'wrong-secret')).status).toBe(401);

    // 2. Sai Chat ID -> 200 kèm popup từ chối, không sửa DB
    await ctx.env.DB.prepare(
      `UPDATE products SET sale_status = 'paused_price_anomaly', cost_vnd = 999, pending_cost_vnd = 3119, price_vnd = 2000, pause_reason = 'test' WHERE id = 'prod_capcut_pro'`,
    ).run();
    const wrongChatRes = await sendWebhook(
      ctx,
      callbackUpdate('pa:prod_capcut_pro:4000', { chatId: '-100999000111' }),
    );
    expect(wrongChatRes.status).toBe(200);
    expect(calls.at(-1)?.method).toBe('answerCallbackQuery');
    expect(calls.at(-1)?.body?.show_alert).toBe(true);
    const unchanged = await ctx.env.DB.prepare('SELECT sale_status FROM products WHERE id = ?1')
      .bind('prod_capcut_pro')
      .first<{ sale_status: string }>();
    expect(unchanged?.sale_status).toBe('paused_price_anomaly');

    // 3. Guard từ chối mức giá cũ thấp hơn pending_cost_vnd
    calls.length = 0;
    const staleRes = await sendWebhook(ctx, callbackUpdate('pa:prod_capcut_pro:3000'));
    expect(staleRes.status).toBe(200);
    expect(calls[0]?.body?.show_alert).toBe(true);
    expect(String(calls[0]?.body?.text)).toContain('3.119₫');

    // 4. Duyệt pa hợp lệ -> mở bán lại và ghi audit_logs
    calls.length = 0;
    const approveRes = await sendWebhook(ctx, callbackUpdate('pa:prod_capcut_pro:4000'));
    expect(approveRes.status).toBe(200);
    const approved = await ctx.env.DB.prepare(
      'SELECT cost_vnd, price_vnd, pending_cost_vnd, sale_status, pause_reason FROM products WHERE id = ?1',
    )
      .bind('prod_capcut_pro')
      .first<{
        cost_vnd: number;
        price_vnd: number;
        pending_cost_vnd: number | null;
        sale_status: string;
        pause_reason: string | null;
      }>();
    expect(approved).toEqual({
      cost_vnd: 3119,
      price_vnd: 4000,
      pending_cost_vnd: null,
      sale_status: 'active',
      pause_reason: null,
    });
    const audit = await ctx.env.DB.prepare(
      `SELECT action, metadata_json FROM audit_logs WHERE action = 'product_price_approved' AND entity_id = 'prod_capcut_pro'`,
    ).first<{ action: string; metadata_json: string }>();
    expect(audit).toBeTruthy();
    expect(audit!.metadata_json).toContain('"source":"telegram"');
    expect(calls.some((c) => c.method === 'editMessageText')).toBe(true);

    // 5. Bấm lại lần nữa -> idempotent, báo trạng thái hiện tại
    calls.length = 0;
    await sendWebhook(ctx, callbackUpdate('pa:prod_capcut_pro:4000'));
    expect(String(calls[0]?.body?.text)).toContain('Đang bán');

    // 6. pk cho giá cố định: cho phép khi giá bán >= vốn mới, chặn khi lỗ
    await ctx.env.DB.prepare(
      `UPDATE products SET sale_status = 'paused_loss_risk', pricing_mode = 'fixed', cost_vnd = 80000, pending_cost_vnd = 90000, price_vnd = 95000 WHERE id = 'prod_capcut_pro'`,
    ).run();
    await sendWebhook(ctx, callbackUpdate('pk:prod_capcut_pro'));
    const kept = await ctx.env.DB.prepare(
      'SELECT cost_vnd, price_vnd, sale_status FROM products WHERE id = ?1',
    )
      .bind('prod_capcut_pro')
      .first<{ cost_vnd: number; price_vnd: number; sale_status: string }>();
    expect(kept).toEqual({ cost_vnd: 90000, price_vnd: 95000, sale_status: 'active' });

    await ctx.env.DB.prepare(
      `UPDATE products SET sale_status = 'paused_loss_risk', pricing_mode = 'fixed', cost_vnd = 80000, pending_cost_vnd = 110000, price_vnd = 95000 WHERE id = 'prod_capcut_pro'`,
    ).run();
    calls.length = 0;
    await sendWebhook(ctx, callbackUpdate('pk:prod_capcut_pro'));
    expect(calls[0]?.body?.show_alert).toBe(true);

    // 7. po chuyển hết hàng thủ công (pause_reason = NULL)
    await sendWebhook(ctx, callbackUpdate('po:prod_capcut_pro'));
    const oos = await ctx.env.DB.prepare(
      'SELECT sale_status, pause_reason FROM products WHERE id = ?1',
    )
      .bind('prod_capcut_pro')
      .first<{ sale_status: string; pause_reason: string | null }>();
    expect(oos).toEqual({ sale_status: 'out_of_stock', pause_reason: null });

    // 8. fr chạy đối soát ví
    calls.length = 0;
    await sendWebhook(ctx, callbackUpdate('fr'));
    expect(String(calls[0]?.body?.text)).toContain('khớp');

    // 9. test:ok phản hồi nút kiểm tra
    calls.length = 0;
    await sendWebhook(ctx, callbackUpdate('test:ok'));
    expect(String(calls[0]?.body?.text)).toContain('hoạt động tốt');
  });

  it('enforces 2-step confirmation for escalated orders and allows cancel/confirm retry', async () => {
    const ctx = createTestContext();
    await configureTelegram(ctx, { appOrigin: 'https://tiemdigital.pages.dev' });
    await ctx.seedUser({ id: 'u_tg', username: 'u_tg' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u_tg',
      amountVnd: 100_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'tg_ord',
      idempotencyKey: 'tg_ord_seed',
    });
    await ctx.seedSupplier({ id: 'sup_tg', code: 'tg_sup', adapterKey: 'mock_tg_sup' });
    await ctx.seedOffer({
      id: 'off_tg',
      productId: 'prod_capcut_pro',
      supplierId: 'sup_tg',
      externalProductId: 'tg1',
      priority: 1,
      costVnd: 40_000,
    });

    let shouldDeliver = false;
    registerSupplierAdapter({
      adapterKey: 'mock_tg_sup',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 40_000, stockCount: 5, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        if (!shouldDeliver) {
          return { outcome: 'failed', error: 'temporary out' };
        }
        return { outcome: 'succeeded', deliveredPayloads: ['acc@tg|pass123'], unitCostVnd: 40_000 };
      },
    });

    const created = await createOrder(ctx.env, {
      userId: 'u_tg',
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'tg_retry_order_1',
    });
    expect(created.ok).toBe(true);
    const orderId = created.order!.id;

    // Giả lập giao dịch NCC đã escalated_ticket
    await ctx.env.DB.prepare(
      `UPDATE supplier_purchases SET status = 'escalated_ticket' WHERE order_id = ?1`,
    )
      .bind(orderId)
      .run();

    const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
    mockTelegramApi(calls);
    shouldDeliver = true;

    // or bị chặn và đổi nút sang xác nhận 2 bước oc
    await sendWebhook(ctx, callbackUpdate(`or:${orderId}`));
    expect(calls.some((c) => c.method === 'answerCallbackQuery' && c.body?.show_alert === true)).toBe(true);
    const markupEdit = calls.find((c) => c.method === 'editMessageReplyMarkup');
    expect(JSON.stringify(markupEdit?.body?.reply_markup)).toContain(`oc:${orderId}`);

    // Bước 1: oc đổi nút sang ox / cx
    calls.length = 0;
    await sendWebhook(ctx, callbackUpdate(`oc:${orderId}`));
    const confirmMarkup = calls.find((c) => c.method === 'editMessageReplyMarkup');
    expect(JSON.stringify(confirmMarkup?.body?.reply_markup)).toContain(`ox:${orderId}`);
    expect(JSON.stringify(confirmMarkup?.body?.reply_markup)).toContain('"cx"');

    // Hủy cx
    calls.length = 0;
    await sendWebhook(ctx, callbackUpdate('cx'));
    expect(String(calls[0]?.body?.text)).toContain('Đã hủy');

    // Bước 2: ox giao hàng thành công
    calls.length = 0;
    await sendWebhook(ctx, callbackUpdate(`ox:${orderId}`));
    const delivered = await ctx.env.DB.prepare('SELECT status FROM orders WHERE id = ?1')
      .bind(orderId)
      .first<{ status: string }>();
    expect(delivered?.status).toBe('delivered');
    const items = await ctx.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM delivered_items WHERE order_id = ?1',
    )
      .bind(orderId)
      .first<{ cnt: number }>();
    expect(items?.cnt).toBe(1);
  });
});
