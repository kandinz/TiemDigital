import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleScheduledCron } from '../workers/cron.ts';
import { encryptSecret } from '../workers/lib/crypto.ts';
import { setEncryptedSetting, setSetting } from '../workers/lib/settings.ts';
import {
  deriveTelegramWebhookSecret,
  setAlertTransport,
} from '../workers/services/notifications.ts';
import { syncActiveSupplierPrices } from '../workers/services/suppliers.ts';
import { registerSupplierAdapter } from '../workers/suppliers/registry.ts';
import { creditWalletAtomic, getWalletBalance } from '../workers/services/wallet.ts';
import { Browser, send } from './helpers/client.ts';
import { FakeHub, signEvent } from './helpers/fakeHub.ts';
import { createTestContext, type TestContext } from './helpers/testEnv.ts';

const BOT_TOKEN = '987654321:SHOPTOKEN_abcdefghijklmnopqrstuv';
const BOT_USERNAME = 'tiemdigital_shop_bot';
const ADMIN_CHAT_ID = '-100111222333';
const CUSTOMER_CHAT_ID = 555666777;
const OTHER_CHAT_ID = 888999000;

interface RecordedTelegramCall {
  method: string;
  body: Record<string, unknown> | null;
  formData: FormData | null;
}

describe('Telegram storefront sync, 2-way account linking, checkout & broadcasts', () => {
  let ctx: TestContext;
  let hub: FakeHub;
  let adminBrowser: Browser;
  let customerBrowser: Browser;
  let tgCalls: RecordedTelegramCall[];
  let tgBehavior: (method: string, body: Record<string, unknown> | null) => Response | null;

  beforeEach(async () => {
    ctx = createTestContext();
    hub = new FakeHub();
    tgCalls = [];
    tgBehavior = () => null;

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url.startsWith('https://api.telegram.org/')) {
        const match = /\/bot[^/]+\/([^?]+)/.exec(url);
        const method = match?.[1] ?? url;
        const formData = init?.body instanceof FormData ? init.body : null;
        const body =
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : null;
        tgCalls.push({ method, body, formData });
        const custom = tgBehavior(method, body);
        if (custom) return custom;
        if (method === 'getMe') {
          return Response.json({ ok: true, result: { username: BOT_USERNAME, first_name: 'Tiem Digital' } });
        }
        return Response.json({ ok: true, result: { message_id: tgCalls.length } });
      }
      return hub.fetch(input, init);
    });

    await setSetting(ctx.env.DB, 'alerts.telegram_enabled', true);
    await setSetting(ctx.env.DB, 'telegram.shop_enabled', true);
    await setSetting(ctx.env.DB, 'telegram.broadcast_enabled', true);
    await setEncryptedSetting(ctx.env.DB, 'alerts.telegram_bot_token', BOT_TOKEN, ctx.env.DELIVERY_KEY);
    await setSetting(ctx.env.DB, 'alerts.telegram_chat_id', ADMIN_CHAT_ID);
    await setSetting(ctx.env.DB, 'alerts.telegram_bot_username', BOT_USERNAME);

    hub.addUser('adm_tg', { preferred_username: 'admin', role: 'admin' });
    hub.addUser('cust_tg', { preferred_username: 'khach_tg', role: 'user' });
    adminBrowser = new Browser(ctx);
    customerBrowser = new Browser(ctx);
    await adminBrowser.signIn(hub, 'adm_tg');
    await customerBrowser.signIn(hub, 'cust_tg');

    // Chuyển sang HTTPS sau khi đăng nhập vì FakeHub cố định callback ở localhost:8787.
    ctx.env.APP_ORIGIN = 'https://tiemdigital.pages.dev';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setAlertTransport(null);
  });

  function sendTgUpdate(update: Record<string, unknown>, secret?: string | null) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = secret === undefined ? deriveTelegramWebhookSecret(ctx.env, BOT_TOKEN) : secret;
    if (token !== null) {
      headers['X-Telegram-Bot-Api-Secret-Token'] = token;
    }
    return send(ctx, '/api/telegram/webhook', {
      method: 'POST',
      headers,
      body: JSON.stringify(update),
    });
  }

  function msgUpdate(text: string, chatId: number = CUSTOMER_CHAT_ID, username = 'khach_tele') {
    return {
      update_id: tgCalls.length + 1,
      message: {
        message_id: tgCalls.length + 10,
        text,
        chat: { id: chatId, type: 'private', username, first_name: 'Khach' },
        from: { id: chatId, username, first_name: 'Khach' },
      },
    };
  }

  function cbUpdate(
    data: string,
    opts?: {
      chatId?: number;
      chatType?: string;
      messageText?: string;
      photo?: boolean;
    },
  ) {
    const chatId = opts?.chatId ?? CUSTOMER_CHAT_ID;
    return {
      update_id: tgCalls.length + 1,
      callback_query: {
        id: `cb_${tgCalls.length + 1}`,
        data,
        from: { id: chatId, username: 'khach_tele', first_name: 'Khach' },
        message: {
          message_id: 50,
          ...(opts?.photo ? { photo: [{ file_id: 'p1' }] } : { text: opts?.messageText ?? 'Menu' }),
          chat: { id: chatId, type: opts?.chatType ?? 'private', username: 'khach_tele' },
        },
      },
    };
  }

  function lastSentText(chatId: number | string = CUSTOMER_CHAT_ID): string {
    const matching = tgCalls.filter(
      (c) =>
        (c.method === 'sendMessage' || c.method === 'editMessageText' || c.method === 'sendPhoto') &&
        String(c.body?.chat_id ?? c.formData?.get('chat_id') ?? '') === String(chatId),
    );
    const last = matching.at(-1);
    return String(last?.body?.text ?? last?.body?.caption ?? last?.formData?.get('caption') ?? '');
  }

  it('reflects newly created categories, products, and variants in real time without leaking costs or stock counts', async () => {
    const catRes = await adminBrowser.sendJson('POST', '/api/admin/categories', {
      slug: 'vpn-premium',
      name: 'VPN Cao Cấp',
      description: 'Bảo mật tốc độ cao',
      isActive: true,
    });
    expect(catRes.status).toBe(201);
    const { id: catId } = (await catRes.json()) as { id: string };

    const prodRes = await adminBrowser.sendJson('POST', '/api/admin/products', {
      categoryId: catId,
      slug: 'nordvpn-2027',
      name: 'NordVPN Premium',
      description: 'Tài khoản chính hãng tốc độ cao',
      fulfillmentMode: 'stock',
      pricingMode: 'fixed',
      costVnd: 11111,
      priceVnd: 59000,
      saleStatus: 'active',
      warrantyType: 'months',
      warrantyDuration: 1,
      variants: [
        {
          name: '1 Tháng',
          priceVnd: 59000,
          costVnd: 11111,
          warrantyType: 'months',
          warrantyDuration: 1,
          isDefault: true,
          isActive: true,
        },
        {
          name: '6 Tháng',
          priceVnd: 199000,
          costVnd: 55555,
          warrantyType: 'months',
          warrantyDuration: 6,
          isDefault: false,
          isActive: true,
        },
      ],
    });
    expect(prodRes.status).toBe(201);
    const { id: prodId } = (await prodRes.json()) as { id: string };

    await sendTgUpdate(msgUpdate('/shop'));
    expect(lastSentText()).toContain('DANH MỤC SẢN PHẨM');
    const catButtons = JSON.stringify(tgCalls.at(-1)?.body?.reply_markup ?? {});
    expect(catButtons).toContain(`tg:cat:${catId}:0`);
    expect(catButtons).toContain('VPN Cao Cấp (1)');

    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate(`tg:cat:${catId}:0`));
    const listText = lastSentText();
    const listButtons = JSON.stringify(tgCalls.at(-1)?.body?.reply_markup ?? {});
    expect(listText).toContain('VPN Cao Cấp');
    expect(listButtons).toContain(`tg:p:${prodId}`);
    expect(listButtons).toContain('Từ 59.000₫');

    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate(`tg:p:${prodId}`));
    const detailText = lastSentText();
    expect(detailText).toContain('NordVPN Premium');
    expect(detailText).toContain('59.000₫');
    expect(detailText).not.toContain('11.111');
    expect(detailText).not.toContain('55.555');

    const varRow = await ctx.env.DB.prepare(
      `SELECT id FROM product_variants WHERE product_id = ?1 AND name = '6 Tháng'`,
    )
      .bind(prodId)
      .first<{ id: string }>();
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate(`tg:v:${varRow!.id}`));
    expect(lastSentText()).toContain('199.000₫');
    expect(lastSentText()).toContain('6 Tháng');
  });

  it('shows all active categories without all-products button and uses compact small-media preview for raster logos', async () => {
    const pngCatRes = await adminBrowser.sendJson('POST', '/api/admin/categories', {
      slug: 'cat-logo-png',
      name: 'Danh mục PNG',
      description: 'Mô tả logo PNG',
      logoUrl: '/api/catalog/media/logo_a1b2c3d4.png',
      isActive: true,
    });
    expect(pngCatRes.status).toBe(201);
    const { id: pngCatId } = (await pngCatRes.json()) as { id: string };

    const svgCatRes = await adminBrowser.sendJson('POST', '/api/admin/categories', {
      slug: 'cat-logo-svg',
      name: 'Danh mục SVG',
      description: 'Mô tả logo SVG',
      logoUrl: '/api/catalog/media/logo_deadbeef.svg',
      isActive: true,
    });
    expect(svgCatRes.status).toBe(201);
    const { id: svgCatId } = (await svgCatRes.json()) as { id: string };

    for (let i = 1; i <= 5; i += 1) {
      const extraRes = await adminBrowser.sendJson('POST', '/api/admin/categories', {
        slug: `cat-extra-${i}`,
        name: `Extra Cat ${i}`,
        description: '',
        isActive: true,
      });
      expect(extraRes.status).toBe(201);
    }

    const prodRes = await adminBrowser.sendJson('POST', '/api/admin/products', {
      categoryId: pngCatId,
      slug: 'png-prod-1',
      name: 'PNG Prod 1',
      fulfillmentMode: 'manual',
      pricingMode: 'fixed',
      costVnd: 10000,
      priceVnd: 25000,
      saleStatus: 'active',
    });
    expect(prodRes.status).toBe(201);

    tgCalls.length = 0;
    await sendTgUpdate(msgUpdate('/shop'));
    const allCatText = lastSentText();
    const allCatMarkup = JSON.stringify(tgCalls.at(-1)?.body?.reply_markup ?? {});
    expect(allCatText).toContain('DANH MỤC SẢN PHẨM');
    expect(allCatText).not.toContain('trang 1/');
    expect(allCatMarkup).toContain(`tg:cat:${pngCatId}:0`);
    expect(allCatMarkup).toContain(`tg:cat:${svgCatId}:0`);
    expect(allCatMarkup).toContain('Extra Cat 5 (0)');
    expect(allCatMarkup).not.toContain('tg:cats:1');
    expect(allCatMarkup).not.toContain('1/2');
    expect(allCatMarkup).not.toContain('tg:all:0');
    expect(allCatMarkup).not.toContain('Tất cả sản phẩm');
    expect(allCatMarkup).toContain('tg:search');
    expect(allCatMarkup).toContain('tg:home');

    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate(`tg:cat:${pngCatId}:0`));
    const catEditCall = tgCalls.find((c) => c.method === 'editMessageText');
    expect(catEditCall).toBeTruthy();
    expect(tgCalls.some((c) => c.method === 'sendPhoto')).toBe(false);
    expect(tgCalls.some((c) => c.method === 'sendDocument')).toBe(false);
    const previewOpts = catEditCall?.body?.link_preview_options as Record<string, unknown> | undefined;
    expect(previewOpts?.is_disabled).toBe(false);
    expect(previewOpts?.prefer_small_media).toBe(true);
    expect(previewOpts?.show_above_text).toBe(true);
    const previewUrl = String(previewOpts?.url ?? '');
    expect(previewUrl).toMatch(
      new RegExp(`^https://tiemdigital\\.pages\\.dev/api/catalog/categories/${pngCatId}/preview\\?v=logo_a1b2c3d4_1$`),
    );

    const parsedPreview = new URL(previewUrl);
    const previewPath = `${parsedPreview.pathname}${parsedPreview.search}`;
    const botRes = await send(ctx, previewPath, {
      headers: { 'User-Agent': 'TelegramBot (like TwitterBot)' },
    });
    expect(botRes.status).toBe(200);
    expect(botRes.headers.get('content-type')).toContain('text/html');
    const html = await botRes.text();
    expect(html).toContain('property="og:title" content="Danh mục PNG"');
    expect(html).toContain('property="og:description" content="Mô tả logo PNG"');
    expect(html).toContain(
      'property="og:image" content="https://tiemdigital.pages.dev/api/catalog/media/logo_a1b2c3d4.png"',
    );
    expect(html).toContain('name="twitter:card" content="summary"');
    expect(html).not.toContain('property="og:url"');

    const browserRes = await send(ctx, previewPath, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      redirect: 'manual',
    });
    expect(browserRes.status).toBe(302);
    expect(browserRes.headers.get('location')).toBe(
      'https://tiemdigital.pages.dev/?category=cat-logo-png',
    );

    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate(`tg:cat:${svgCatId}:0`));
    const svgEditCall = tgCalls.find((c) => c.method === 'editMessageText');
    expect(svgEditCall).toBeTruthy();
    expect(tgCalls.some((c) => c.method === 'sendPhoto')).toBe(false);
    expect(svgEditCall?.body?.link_preview_options).toEqual({ is_disabled: true });

    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:cats:0'));
    const backCall = tgCalls.find((c) => c.method === 'editMessageText');
    expect(backCall?.body?.link_preview_options).toEqual({ is_disabled: true });
  });

  it('links and unlinks accounts in both directions (Web → Telegram and Telegram → Web) with single-use tokens', async () => {
    // Web -> Telegram via deep-link
    const tokenRes = await customerBrowser.sendJson('POST', '/api/account/telegram/link-token', {});
    expect(tokenRes.status).toBe(200);
    const tokenData = (await tokenRes.json()) as {
      deepLinkUrl: string;
      shortCode: string;
      botUsername: string;
    };
    expect(tokenData.botUsername).toBe(BOT_USERNAME);
    expect(tokenData.deepLinkUrl).toMatch(new RegExp(`^https://t\\.me/${BOT_USERNAME}\\?start=link_`));

    const startArg = tokenData.deepLinkUrl.split('?start=')[1];
    tgCalls.length = 0;
    await sendTgUpdate(msgUpdate(`/start ${startArg}`));
    expect(lastSentText()).toContain('Đã kết nối tài khoản Web');
    expect(lastSentText()).toContain('@khach_tg');

    // Token reuse must fail
    tgCalls.length = 0;
    await sendTgUpdate(msgUpdate(`/start ${startArg}`, OTHER_CHAT_ID, 'attacker'));
    expect(lastSentText(OTHER_CHAT_ID)).toContain('không tồn tại, đã được sử dụng hoặc đã hết hạn');

    const statusRes = await customerBrowser.send('/api/account/telegram');
    expect(await statusRes.json()).toMatchObject({
      botConfigured: true,
      linked: true,
      telegramUsername: 'khach_tele',
      chatId: String(CUSTOMER_CHAT_ID),
      notifyProducts: true,
    });

    // Updating profile name without telegramChatId must keep existing link
    await customerBrowser.sendJson('PATCH', '/api/account/profile', { name: 'Khach Updated' });
    const userRow = await ctx.env.DB.prepare('SELECT telegramChatId FROM user WHERE id = ?1')
      .bind('cust_tg')
      .first<{ telegramChatId: string | null }>();
    expect(userRow?.telegramChatId).toBe(String(CUSTOMER_CHAT_ID));

    // Unlink cleanly from Web
    const unlinkRes = await customerBrowser.send('/api/account/telegram/link', { method: 'DELETE' });
    expect(unlinkRes.status).toBe(200);
    expect(await (await customerBrowser.send('/api/account/telegram')).json()).toMatchObject({
      linked: false,
    });

    // Web -> Telegram via /link SHORT_CODE
    const token2 = (await (
      await customerBrowser.sendJson('POST', '/api/account/telegram/link-token', {})
    ).json()) as { shortCode: string };
    tgCalls.length = 0;
    await sendTgUpdate(msgUpdate(`/link ${token2.shortCode.toLowerCase()}`));
    expect(lastSentText()).toContain('Đã kết nối tài khoản Web');

    await customerBrowser.send('/api/account/telegram/link', { method: 'DELETE' });

    // Telegram -> Web flow
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:link', { chatId: OTHER_CHAT_ID }));
    const linkMarkup = JSON.stringify(tgCalls.at(-1)?.body?.reply_markup ?? {});
    const urlMatch = /https:\/\/tiemdigital\.pages\.dev\/account\?tg_link=([^"]+)/.exec(linkMarkup);
    expect(urlMatch).toBeTruthy();
    const rawTgToken = decodeURIComponent(urlMatch![1]);

    const previewRes = await customerBrowser.send(
      `/api/account/telegram/link-preview?token=${encodeURIComponent(rawTgToken)}`,
    );
    expect(previewRes.status).toBe(200);
    expect(await previewRes.json()).toMatchObject({
      ok: true,
      preview: { chatId: String(OTHER_CHAT_ID) },
    });

    tgCalls.length = 0;
    const completeRes = await customerBrowser.sendJson('POST', '/api/account/telegram/link-complete', {
      token: rawTgToken,
    });
    expect(completeRes.status).toBe(200);
    expect(lastSentText(OTHER_CHAT_ID)).toContain('LIÊN KẾT TÀI KHOẢN THÀNH CÔNG');
    expect(
      (await customerBrowser.sendJson('POST', '/api/account/telegram/link-complete', { token: rawTgToken }))
        .status,
    ).toBe(410);
  });

  it('completes wallet checkout with customer input, prevents double order, and syncs orders to Web', async () => {
    const tokenRes = (await (
      await customerBrowser.sendJson('POST', '/api/account/telegram/link-token', {})
    ).json()) as { shortCode: string };
    await sendTgUpdate(msgUpdate(`/link ${tokenRes.shortCode}`));

    await creditWalletAtomic(ctx.env.DB, {
      userId: 'cust_tg',
      amountVnd: 500_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'tg_wallet',
      idempotencyKey: 'tg_wallet_seed_1',
    });

    // Seed stock for prod_chatgpt_plus
    await ctx.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
       VALUES ('stk_tg_1', 'prod_chatgpt_plus', ?1, 200000, 'available', ?2)`,
    )
      .bind(await encryptSecret('gpt@mail.test|secretpass', ctx.env.DELIVERY_KEY), Date.now())
      .run();

    // Start buy flow for product requiring customer input (prod_canva_pro_upgrade)
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:buy:prod_canva_pro_upgrade'));
    expect(lastSentText()).toContain('NHẬP THÔNG TIN ĐƠN HÀNG');
    await sendTgUpdate(msgUpdate('buyer@canva.test'));
    expect(lastSentText()).toContain('XÁC NHẬN ĐẶT HÀNG');
    expect(lastSentText()).toContain('buyer@canva.test');

    // Now buy stock product via wallet
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:buy:prod_chatgpt_plus'));
    expect(lastSentText()).toContain('XÁC NHẬN ĐẶT HÀNG');
    expect(JSON.stringify(tgCalls.at(-1)?.body?.reply_markup)).toContain('tg:pay:w');

    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:pay:w'));
    const paidMsg = lastSentText();
    expect(paidMsg).toContain('ĐẶT HÀNG THÀNH CÔNG');
    expect(paidMsg).toContain('gpt@mail.test|secretpass');

    // Pressing pay again immediately must NOT create a second order
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:pay:w'));
    const countOrders = await ctx.env.DB.prepare('SELECT COUNT(*) AS n FROM orders WHERE user_id = ?1')
      .bind('cust_tg')
      .first<number>('n');
    expect(countOrders).toBe(1);

    // Order is visible on Web API
    const webOrders = (await (await customerBrowser.send('/api/orders')).json()) as {
      orders: Array<{ id: string; status: string }>;
    };
    expect(webOrders.orders).toHaveLength(1);
    expect(webOrders.orders[0].status).toBe('delivered');
  });

  it('supports VietQR PNG order payment & top-up on Telegram and auto-delivers when Hub reports payment', async () => {
    const tokenRes = (await (
      await customerBrowser.sendJson('POST', '/api/account/telegram/link-token', {})
    ).json()) as { shortCode: string };
    await sendTgUpdate(msgUpdate(`/link ${tokenRes.shortCode}`));

    await ctx.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
       VALUES ('stk_qr_1', 'prod_chatgpt_plus', ?1, 200000, 'available', ?2)`,
    )
      .bind(await encryptSecret('qr_acc@test.com|qrpass', ctx.env.DELIVERY_KEY), Date.now())
      .run();

    await sendTgUpdate(cbUpdate('tg:buy:prod_chatgpt_plus'));
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:pay:q'));

    const photoCall = tgCalls.find((c) => c.method === 'sendPhoto');
    expect(photoCall).toBeTruthy();
    expect(photoCall?.formData).toBeTruthy();
    expect(photoCall?.formData?.get('parse_mode')).toBe('HTML');
    const orderPhoto: unknown = photoCall?.formData?.get('photo');
    expect(orderPhoto).toBeInstanceOf(Blob);
    if (!(orderPhoto instanceof Blob)) {
      throw new Error('Expected order photo to be a Blob');
    }
    expect(orderPhoto.type).toBe('image/png');
    const orderPhotoBytes = new Uint8Array(await orderPhoto.arrayBuffer());
    expect(orderPhotoBytes.byteLength).toBeGreaterThan(0);
    expect(Array.from(orderPhotoBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const orderCaption = String(photoCall?.formData?.get('caption') ?? '');
    expect(orderCaption).toContain('THANH TOÁN ĐƠN');
    expect(orderCaption).toContain('Nam A Bank');
    expect(orderCaption).toContain('STK:');
    expect(orderCaption).toContain('Chủ TK:');
    expect(orderCaption).toContain('Số tiền:');
    expect(orderCaption).toContain('Hết hạn:');
    expect(orderCaption).toContain('tự động giao hàng');
    expect(orderCaption).not.toContain('BIN ');
    expect(orderCaption).not.toContain('Ưu đãi / giữ mã');
    expect(orderCaption).not.toContain('• <b>Mã đơn:</b>');

    const intent = await ctx.env.DB.prepare(
      `SELECT id, payable_vnd FROM payment_intents WHERE user_id = 'cust_tg' AND kind = 'order' ORDER BY created_at DESC LIMIT 1`,
    ).first<{ id: string; payable_vnd: number }>();
    expect(intent).toBeTruthy();
    const orderReplyMarkup = String(photoCall?.formData?.get('reply_markup') ?? '');
    expect(orderReplyMarkup).toContain(`tg:chk:${intent!.id}`);
    expect(orderReplyMarkup).toContain(`/pay/${intent!.id}`);
    expect(orderReplyMarkup).toContain('tg:ord:');

    // Check payment button on photo message triggers Hub read
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate(`tg:chk:${intent!.id}`, { photo: true }));
    expect(hub.calls).toContain(`GET /api/payments/${intent!.id}`);

    // Hub notifies payment -> order auto-delivers AND pushes credentials to Telegram
    tgCalls.length = 0;
    const hubRes = await send(
      ctx,
      '/api/hub/events',
      signEvent({
        transactionId: 'tx_tg_order_1',
        type: 'paid',
        ref: intent!.id,
        userId: 'cust_tg',
        amount: intent!.payable_vnd,
        paidAt: Date.now(),
      }),
    );
    expect(hubRes.status).toBe(200);
    expect(lastSentText()).toContain('THANH TOÁN &amp; GIAO HÀNG');
    expect(lastSentText()).toContain('qr_acc@test.com|qrpass');

    // Top-up on Telegram
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:top:100000'));
    const topupPhotoCall = tgCalls.find((c) => c.method === 'sendPhoto');
    expect(topupPhotoCall).toBeTruthy();
    expect(topupPhotoCall?.formData).toBeTruthy();
    const topupPhoto: unknown = topupPhotoCall?.formData?.get('photo');
    expect(topupPhoto).toBeInstanceOf(Blob);
    if (!(topupPhoto instanceof Blob)) {
      throw new Error('Expected top-up photo to be a Blob');
    }
    expect(topupPhoto.type).toBe('image/png');
    const topupPhotoBytes = new Uint8Array(await topupPhoto.arrayBuffer());
    expect(Array.from(topupPhotoBytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const topupCaption = String(topupPhotoCall?.formData?.get('caption') ?? '');
    expect(topupCaption).toContain('NẠP VÍ');
    expect(topupCaption).toContain('tự động cộng đủ vào ví');
    expect(topupCaption).not.toContain('gửi hàng');
    expect(topupCaption).not.toContain('giao hàng');
    const topupIntent = await ctx.env.DB.prepare(
      `SELECT id, payable_vnd FROM payment_intents WHERE user_id = 'cust_tg' AND kind = 'wallet_topup' ORDER BY created_at DESC LIMIT 1`,
    ).first<{ id: string; payable_vnd: number }>();
    expect(topupIntent).toBeTruthy();

    tgCalls.length = 0;
    const topupEventRes = await send(
      ctx,
      '/api/hub/events',
      signEvent({
        transactionId: 'tx_tg_topup_1',
        type: 'paid',
        ref: topupIntent!.id,
        userId: 'cust_tg',
        amount: topupIntent!.payable_vnd,
        paidAt: Date.now(),
      }),
    );
    expect(topupEventRes.status).toBe(200);
    expect(await getWalletBalance(ctx.env.DB, 'cust_tg')).toBe(100_000);
    expect(lastSentText()).toContain('ĐÃ CỘNG TIỀN VÀO VÍ');
    expect(lastSentText()).toContain('100.000₫');
  });

  it('broadcasts new products & stock imports with cooldown, respects opt-out, marks blocked users, and uses deep-links for channels', async () => {
    await setSetting(ctx.env.DB, 'telegram.broadcast_channel_id', '@tiemdigital_channel');

    // Two unlinked subscribers; third will opt out
    await sendTgUpdate(msgUpdate('/start', CUSTOMER_CHAT_ID, 'sub_one'));
    const homeMenuMarkup = JSON.stringify(
      tgCalls
        .filter((c) => c.method === 'sendMessage' && String(c.body?.chat_id) === String(CUSTOMER_CHAT_ID))
        .at(-1)?.body?.reply_markup ?? {},
    );
    expect(homeMenuMarkup).not.toContain('tg:ntf');
    expect(homeMenuMarkup).not.toContain('thông báo SP');
    expect(homeMenuMarkup).toContain('tg:cats:0');
    expect(homeMenuMarkup).toContain('tg:sup');
    expect(homeMenuMarkup).toContain('https://tiemdigital.pages.dev/');
    await sendTgUpdate(msgUpdate('/start', OTHER_CHAT_ID, 'sub_two'));
    await sendTgUpdate(msgUpdate('/notify', OTHER_CHAT_ID, 'sub_two'));

    // New product triggers broadcast to sub_one + channel (not opted-out sub_two)
    tgCalls.length = 0;
    const createRes = await adminBrowser.sendJson('POST', '/api/admin/products', {
      categoryId: 'cat_ai',
      slug: 'claude-pro-new',
      name: 'Claude Pro Mới',
      fulfillmentMode: 'stock',
      pricingMode: 'fixed',
      costVnd: 150000,
      priceVnd: 250000,
      saleStatus: 'active',
    });
    expect(createRes.status).toBe(201);
    const { id: prodId } = (await createRes.json()) as { id: string };

    const channelSend = tgCalls.find(
      (c) => c.method === 'sendMessage' && c.body?.chat_id === '@tiemdigital_channel',
    );
    expect(channelSend).toBeTruthy();
    expect(String(channelSend?.body?.text)).toContain('SẢN PHẨM MỚI LÊN KỆ');
    expect(String(channelSend?.body?.text)).not.toContain('150.000');
    expect(JSON.stringify(channelSend?.body?.reply_markup)).toContain(
      `https://t.me/${BOT_USERNAME}?start=p_${prodId}`,
    );

    const subOneSend = tgCalls.find(
      (c) => c.method === 'sendMessage' && String(c.body?.chat_id) === String(CUSTOMER_CHAT_ID),
    );
    expect(subOneSend).toBeTruthy();
    expect(JSON.stringify(subOneSend?.body?.reply_markup)).toContain(`tg:p:${prodId}`);
    expect(
      tgCalls.some((c) => c.method === 'sendMessage' && String(c.body?.chat_id) === String(OTHER_CHAT_ID)),
    ).toBe(false);

    // Import stock triggers restock broadcast (no stock count or cost leaked)
    tgCalls.length = 0;
    const importRes = await adminBrowser.sendJson('POST', '/api/admin/stock/import', {
      productId: prodId,
      costVnd: 140000,
      linesText: 'acc1|pw1\nacc2|pw2\nacc3|pw3',
    });
    expect(importRes.status).toBe(201);
    const restockMsg = tgCalls.find(
      (c) => c.method === 'sendMessage' && String(c.body?.chat_id) === String(CUSTOMER_CHAT_ID),
    );
    expect(String(restockMsg?.body?.text)).toContain('ĐÃ BỔ SUNG TỒN KHO');
    expect(String(restockMsg?.body?.text)).not.toContain('140.000');
    expect(String(restockMsg?.body?.text)).not.toContain('3 mã');

    // Second import within 5 minutes is deduplicated by cooldown
    tgCalls.length = 0;
    await adminBrowser.sendJson('POST', '/api/admin/stock/import', {
      productId: prodId,
      costVnd: 140000,
      linesText: 'acc4|pw4',
    });
    expect(tgCalls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);

    // Supplier restock marks blocked subscriber when Telegram returns 403
    await ctx.env.DB.prepare(
      `UPDATE products SET fulfillment_mode = 'supplier', sale_status = 'out_of_stock', pause_reason = 'No supplier offer currently has available stock' WHERE id = 'prod_capcut_pro'`,
    ).run();
    await ctx.seedSupplier({ id: 'sup_rs', code: 'sup_rs', adapterKey: 'mock_rs' });
    await ctx.seedOffer({
      id: 'off_rs',
      productId: 'prod_capcut_pro',
      supplierId: 'sup_rs',
      externalProductId: 'sku_rs',
      priority: 1,
      costVnd: 50000,
    });
    registerSupplierAdapter({
      adapterKey: 'mock_rs',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 50000, stockCount: 10, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500000 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'unused' };
      },
    });
    tgBehavior = (method, body) => {
      if (method === 'sendMessage' && String(body?.chat_id) === String(CUSTOMER_CHAT_ID)) {
        return Response.json(
          { ok: false, description: 'Forbidden: bot was blocked by the user' },
          { status: 403 },
        );
      }
      return null;
    };
    await syncActiveSupplierPrices(ctx.env, Date.now());
    const subAfter = await ctx.env.DB.prepare(
      'SELECT is_blocked FROM telegram_subscribers WHERE chat_id = ?1',
    )
      .bind(String(CUSTOMER_CHAT_ID))
      .first<{ is_blocked: number }>();
    expect(subAfter?.is_blocked).toBe(1);
  });

  it('upgrades Telegram webhook to version 2 (message + callback_query) in cron while preserving admin callback security', async () => {
    tgCalls.length = 0;
    await handleScheduledCron(ctx.env, '* * * * *', Date.now());
    const setHook = tgCalls.find((c) => c.method === 'setWebhook');
    expect(setHook).toBeTruthy();
    expect(setHook?.body?.allowed_updates).toEqual(['message', 'callback_query']);
    expect(tgCalls.some((c) => c.method === 'setMyCommands')).toBe(true);

    // Admin callback from unauthorized chat stays blocked
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('fr', { chatId: CUSTOMER_CHAT_ID }));
    expect(tgCalls[0]?.method).toBe('answerCallbackQuery');
    expect(tgCalls[0]?.body?.show_alert).toBe(true);

    // Shop callback in group chat is rejected politely
    tgCalls.length = 0;
    await sendTgUpdate(cbUpdate('tg:home', { chatId: -100111222333, chatType: 'supergroup' }));
    expect(tgCalls[0]?.method).toBe('answerCallbackQuery');
    expect(tgCalls[0]?.body?.show_alert).toBe(true);
  });

  it('exposes public Telegram shop bot info on GET /api/catalog/support only when shop is enabled', async () => {
    const enabledRes = await send(ctx, '/api/catalog/support');
    expect(enabledRes.status).toBe(200);
    const enabledData = (await enabledRes.json()) as {
      telegramBot: { username: string; url: string };
    };
    expect(enabledData.telegramBot).toEqual({
      username: BOT_USERNAME,
      url: `https://t.me/${BOT_USERNAME}`,
    });

    await setSetting(ctx.env.DB, 'telegram.shop_enabled', false);
    const disabledRes = await send(ctx, '/api/catalog/support');
    expect(disabledRes.status).toBe(200);
    const disabledData = (await disabledRes.json()) as {
      telegramBot: { username: string; url: string };
    };
    expect(disabledData.telegramBot).toEqual({
      username: '',
      url: '',
    });
  });
});
