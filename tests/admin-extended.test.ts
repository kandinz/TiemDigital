import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerBuiltinAdapters } from '../workers/suppliers/adapters/builtin.ts';
import { decryptSecret, encryptSecret } from '../workers/lib/crypto.ts';
import { sendAdminTelegramAlert, setAlertTransport } from '../workers/services/notifications.ts';
import { Browser, send } from './helpers/client.ts';
import { FakeHub } from './helpers/fakeHub.ts';
import { createTestContext, type TestContext } from './helpers/testEnv.ts';

describe('Extended Admin APIs (bulk suppliers, dashboard analytics, users, settings)', () => {
  let ctx: TestContext;
  let hub: FakeHub;
  let admin: Browser;

  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    ctx = createTestContext();
    registerBuiltinAdapters();
    hub = new FakeHub();
    globalThis.fetch = hub.fetch as typeof fetch;
    hub.addUser('adm_1', { preferred_username: 'admin', role: 'admin' });
    hub.addUser('usr_1', { preferred_username: 'khach1', role: 'user' });
    admin = new Browser(ctx);
    await admin.signIn(hub, 'adm_1');
    const customer = new Browser(ctx);
    await customer.signIn(hub, 'usr_1');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('bulk upserts suppliers, encrypts API keys, and preserves existing key when omitted', async () => {
    const first = await admin.sendJson('POST', '/api/admin/suppliers/bulk', {
      suppliers: [
        {
          code: 'bulk_new_one',
          name: 'Bulk New One',
          adapterKey: 'aitools',
          capabilityGroup: 'key_and_lookup',
          baseUrl: 'https://bulk1.test/',
          apiKey: 'secret-value-1',
          botUrl: '@bulk1_bot',
          badgeColor: 'teal',
          sortOrder: 3,
        },
        {
          code: 'chipitishop',
          name: 'Chipiti Shop Updated',
          adapterKey: 'chipitishop',
          capabilityGroup: 'key_and_lookup',
          baseUrl: 'https://telebot-sale.pod1click.workers.dev',
          botUrl: '@chipiti_shop_bot',
          badgeColor: 'indigo',
          sortOrder: 23,
        },
      ],
    });
    expect(first.status).toBe(200);
    const firstJson = (await first.json()) as { count: number; created: number; updated: number };
    expect(firstJson).toMatchObject({ count: 2, created: 1, updated: 1 });

    const second = await admin.sendJson('POST', '/api/admin/suppliers/bulk', {
      suppliers: [
        {
          code: 'bulk_new_one',
          name: 'Bulk New One Renamed',
          adapterKey: 'aitools',
          capabilityGroup: 'key_and_lookup',
          baseUrl: 'https://bulk1.test',
          botUrl: '@bulk1_bot',
          badgeColor: 'teal',
          sortOrder: 1,
        },
      ],
    });
    expect(second.status).toBe(200);
    const secondJson = (await second.json()) as { count: number; created: number; updated: number };
    expect(secondJson).toMatchObject({ count: 1, created: 0, updated: 1 });

    const row = await ctx.env.DB.prepare(
      'SELECT name, api_key_encrypted, base_url, sort_order FROM suppliers WHERE code = ?1',
    )
      .bind('bulk_new_one')
      .first<{ name: string; api_key_encrypted: string; base_url: string; sort_order: number }>();
    expect(row?.name).toBe('Bulk New One Renamed');
    expect(row?.base_url).toBe('https://bulk1.test');
    expect(row?.sort_order).toBe(1);
    expect(await decryptSecret(row!.api_key_encrypted, ctx.env.DELIVERY_KEY)).toBe('secret-value-1');
  });

  it('returns enriched dashboard payload, users summary, purchases list, and settings roundtrip', async () => {
    const dashRes = await admin.send('/api/admin/dashboard?period=week');
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as Record<string, unknown>;
    expect(dash.period).toBe('week');
    expect(Array.isArray(dash.dailySeries)).toBe(true);
    expect((dash.dailySeries as unknown[]).length).toBe(14);
    expect(Array.isArray(dash.alerts)).toBe(true);
    expect(dash.metrics).toBeDefined();
    expect(dash.summary).toBeDefined();

    const usersRes = await admin.send('/api/admin/users?q=khach');
    expect(usersRes.status).toBe(200);
    const usersData = (await usersRes.json()) as { users: Array<{ username: string }>; summary: { total: number } };
    expect(usersData.summary.total).toBe(2);
    expect(usersData.users).toHaveLength(1);
    expect(usersData.users[0].username).toBe('khach1');

    const purchasesRes = await admin.send('/api/admin/suppliers/purchases');
    expect(purchasesRes.status).toBe(200);
    const purchasesData = (await purchasesRes.json()) as { purchases: unknown[] };
    expect(Array.isArray(purchasesData.purchases)).toBe(true);

    const putSettings = await admin.sendJson('PUT', '/api/admin/settings', {
      defaultMarginPct: 18,
      usdVndRate: 26000,
      idrVndRate: 1.7,
      minTopupVnd: 20000,
      maxTopupVnd: 10000000,
    });
    expect(putSettings.status).toBe(200);
    const getSettings = (await (await admin.send('/api/admin/settings')).json()) as {
      settings: { usdVndRate: number; defaultMarginPct: number };
    };
    expect(getSettings.settings.usdVndRate).toBe(26000);
    expect(getSettings.settings.defaultMarginPct).toBe(18);
  });

  it('deletes unreferenced supplier cleanly', async () => {
    const createRes = await admin.sendJson('POST', '/api/admin/suppliers', {
      code: 'temp_sup',
      name: 'Temp Supplier',
      adapterKey: 'aitools',
      capabilityGroup: 'key_and_lookup',
      baseUrl: 'https://temp.test',
    });
    const created = (await createRes.json()) as { id: string };
    const delRes = await admin.send(`/api/admin/suppliers/${created.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
  });

  it('manages categories CRUD, priority reordering, visibility, and delete protection', async () => {
    const listRes = await admin.send('/api/admin/categories');
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      categories: Array<{ id: string; slug: string; productCount: number; sortOrder: number }>;
    };
    expect(listData.categories.length).toBeGreaterThanOrEqual(4);
    expect(listData.categories.find((c) => c.id === 'cat_ai')?.productCount).toBeGreaterThanOrEqual(1);

    const createRes = await admin.sendJson('POST', '/api/admin/categories', {
      name: 'VPN & Bảo mật',
      slug: 'vpn-bao-mat',
      description: 'Tài khoản VPN tốc độ cao',
      defaultMarginPct: 25,
      isActive: true,
    });
    expect(createRes.status).toBe(201);
    const { id: newCatId } = (await createRes.json()) as { id: string };

    const dupRes = await admin.sendJson('POST', '/api/admin/categories', {
      name: 'Duplicate',
      slug: 'vpn-bao-mat',
    });
    expect(dupRes.status).toBe(409);

    const orderedIds = [
      'cat_media',
      newCatId,
      ...listData.categories.map((c) => c.id).filter((id) => id !== 'cat_media' && id !== newCatId),
    ];
    const reorderRes = await admin.sendJson('PUT', '/api/admin/categories/reorder', { orderedIds });
    expect(reorderRes.status).toBe(200);

    const pubCats = (await (await send(ctx, '/api/catalog/categories')).json()) as {
      categories: Array<{ id: string; sortOrder: number }>;
    };
    expect(pubCats.categories[0].id).toBe('cat_media');
    expect(pubCats.categories[1].id).toBe(newCatId);

    const pubProds = (await (await send(ctx, '/api/catalog/products')).json()) as {
      products: Array<{ categoryId: string }>;
    };
    expect(pubProds.products[0].categoryId).toBe('cat_media');

    const hideRes = await admin.sendJson('PUT', `/api/admin/categories/${newCatId}`, { isActive: false });
    expect(hideRes.status).toBe(200);
    const pubCatsAfterHide = (await (await send(ctx, '/api/catalog/categories')).json()) as {
      categories: Array<{ id: string }>;
    };
    expect(pubCatsAfterHide.categories.some((c) => c.id === newCatId)).toBe(false);

    const hideAiRes = await admin.sendJson('PUT', '/api/admin/categories/cat_ai', { isActive: false });
    expect(hideAiRes.status).toBe(200);
    const pubProdsAfterHide = (await (await send(ctx, '/api/catalog/products')).json()) as {
      products: Array<{ categoryId: string }>;
    };
    expect(pubProdsAfterHide.products.some((p) => p.categoryId === 'cat_ai')).toBe(false);

    const delNonEmpty = await admin.send('/api/admin/categories/cat_ai', { method: 'DELETE' });
    expect(delNonEmpty.status).toBe(409);

    const delEmpty = await admin.send(`/api/admin/categories/${newCatId}`, { method: 'DELETE' });
    expect(delEmpty.status).toBe(200);
  });

  it('exposes boolean inStock without leaking stock counts in public catalog', async () => {
    const listRes = await send(ctx, '/api/catalog/products');
    expect(listRes.status).toBe(200);
    const rawList = await listRes.text();
    expect(rawList).not.toContain('stockAvailable');
    expect(rawList).not.toContain('stock_available');

    const parsedList = JSON.parse(rawList) as {
      products: Array<{ id: string; slug: string; inStock: boolean }>;
    };
    expect(parsedList.products.find((p) => p.id === 'prod_chatgpt_plus')?.inStock).toBe(false);
    expect(parsedList.products.find((p) => p.id === 'prod_canva_pro_upgrade')?.inStock).toBe(true);

    const detailBeforeRes = await send(ctx, '/api/catalog/products/chatgpt-plus-1-thang-cap-san');
    const rawDetailBefore = await detailBeforeRes.text();
    expect(rawDetailBefore).not.toContain('stockAvailable');
    expect(rawDetailBefore).not.toContain('stock_available');
    expect((JSON.parse(rawDetailBefore) as { product: { inStock: boolean } }).product.inStock).toBe(false);

    await ctx.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
       VALUES ('stk_test_in_stock', 'prod_chatgpt_plus', ?1, 280000, 'available', ?2)`,
    )
      .bind(await encryptSecret('user@test.com|pw', ctx.env.DELIVERY_KEY), Date.now())
      .run();

    const detailAfter = (await (
      await send(ctx, '/api/catalog/products/chatgpt-plus-1-thang-cap-san')
    ).json()) as { product: { inStock: boolean } };
    expect(detailAfter.product.inStock).toBe(true);
  });

  it('validates, normalizes, preserves, and publicly exposes support links', async () => {
    const badRes = await admin.sendJson('PUT', '/api/admin/settings', {
      defaultMarginPct: 15,
      usdVndRate: 25500,
      idrVndRate: 1.65,
      minTopupVnd: 10000,
      maxTopupVnd: 5000000,
      supportZaloUrl: 'javascript:alert(1)',
    });
    expect(badRes.status).toBe(400);

    const saveRes = await admin.sendJson('PUT', '/api/admin/settings', {
      defaultMarginPct: 15,
      usdVndRate: 25500,
      idrVndRate: 1.65,
      minTopupVnd: 10000,
      maxTopupVnd: 5000000,
      supportZaloUrl: 'https://zalo.me/0901234567',
      supportTelegramUrl: '@tiemdigital_support',
      supportMessengerUrl: 'https://m.me/tiemdigital',
    });
    expect(saveRes.status).toBe(200);

    const pubSupport = (await (await send(ctx, '/api/catalog/support')).json()) as {
      support: { zaloUrl: string; telegramUrl: string; messengerUrl: string };
    };
    expect(pubSupport.support).toEqual({
      zaloUrl: 'https://zalo.me/0901234567',
      telegramUrl: 'https://t.me/tiemdigital_support',
      messengerUrl: 'https://m.me/tiemdigital',
    });

    const partialUpdate = await admin.sendJson('PUT', '/api/admin/settings', {
      defaultMarginPct: 20,
      usdVndRate: 25800,
      idrVndRate: 1.65,
      minTopupVnd: 10000,
      maxTopupVnd: 5000000,
    });
    expect(partialUpdate.status).toBe(200);

    const pubSupportAfter = (await (await send(ctx, '/api/catalog/support')).json()) as {
      support: { zaloUrl: string; telegramUrl: string; messengerUrl: string };
    };
    expect(pubSupportAfter.support).toEqual({
      zaloUrl: 'https://zalo.me/0901234567',
      telegramUrl: 'https://t.me/tiemdigital_support',
      messengerUrl: 'https://m.me/tiemdigital',
    });
  });

  it('toggles product visibility and out-of-stock status, and protects ordered products from deletion', async () => {
    const outRes = await admin.sendJson('PATCH', '/api/admin/products/prod_canva_pro_upgrade/status', {
      saleStatus: 'out_of_stock',
    });
    expect(outRes.status).toBe(200);
    const catalogOut = (await (await send(ctx, '/api/catalog/products')).json()) as {
      products: Array<{ id: string; inStock: boolean; saleStatus: string }>;
    };
    const canvaOut = catalogOut.products.find((p) => p.id === 'prod_canva_pro_upgrade');
    expect(canvaOut).toMatchObject({ saleStatus: 'out_of_stock', inStock: false });

    const hideRes = await admin.sendJson('PATCH', '/api/admin/products/prod_canva_pro_upgrade/status', {
      saleStatus: 'archived',
    });
    expect(hideRes.status).toBe(200);
    const catalogHidden = (await (await send(ctx, '/api/catalog/products')).json()) as {
      products: Array<{ id: string }>;
    };
    expect(catalogHidden.products.some((p) => p.id === 'prod_canva_pro_upgrade')).toBe(false);
    expect((await send(ctx, '/api/catalog/products/canva-pro-1-nam-nang-cap-chinh-chu')).status).toBe(404);

    const showRes = await admin.sendJson('PATCH', '/api/admin/products/prod_canva_pro_upgrade/status', {
      saleStatus: 'active',
    });
    expect(showRes.status).toBe(200);
    const catalogShown = (await (await send(ctx, '/api/catalog/products')).json()) as {
      products: Array<{ id: string; inStock: boolean }>;
    };
    expect(catalogShown.products.find((p) => p.id === 'prod_canva_pro_upgrade')?.inStock).toBe(true);

    const createRes = await admin.sendJson('POST', '/api/admin/products', {
      categoryId: 'cat_ai',
      slug: 'temp-delete-product',
      name: 'Temp Delete Product',
      fulfillmentMode: 'stock',
      pricingMode: 'fixed',
      costVnd: 10000,
      priceVnd: 20000,
    });
    expect(createRes.status).toBe(201);
    const { id: tempProdId } = (await createRes.json()) as { id: string };

    const offerRes = await admin.sendJson('POST', `/api/admin/products/${tempProdId}/offers`, {
      supplierId: 'sup_storebat',
      externalProductId: 'ext_temp_1',
      priority: 1,
      costVnd: 10000,
      isActive: true,
    });
    expect(offerRes.status).toBe(201);

    const delOk = await admin.send(`/api/admin/products/${tempProdId}`, { method: 'DELETE' });
    expect(delOk.status).toBe(200);
    const deletedRow = await ctx.env.DB.prepare('SELECT id FROM products WHERE id = ?1')
      .bind(tempProdId)
      .first();
    expect(deletedRow).toBeNull();

    await ctx.env.DB.prepare(
      'INSERT OR REPLACE INTO wallets (user_id, balance_vnd, created_at, updated_at) VALUES (?1, 500000, ?2, ?2)',
    )
      .bind('usr_1', Date.now())
      .run();
    const customer = new Browser(ctx);
    await customer.signIn(hub, 'usr_1');
    const orderRes = await customer.sendJson('POST', '/api/orders', {
      items: [{ productId: 'prod_canva_pro_upgrade', quantity: 1, customerInputValue: 'buyer@test.com' }],
      paymentMethod: 'wallet',
      idempotencyKey: 'del_guard_order_1',
    });
    expect(orderRes.status).toBe(201);

    const adminList = (await (await admin.send('/api/admin/products')).json()) as {
      products: Array<{ id: string; orderCount: number }>;
    };
    expect(adminList.products.find((p) => p.id === 'prod_canva_pro_upgrade')?.orderCount).toBeGreaterThanOrEqual(1);

    const delBlocked = await admin.send('/api/admin/products/prod_canva_pro_upgrade', { method: 'DELETE' });
    expect(delBlocked.status).toBe(409);
  });

  it('uploads category and product logos (including SVG) to KV and serves them publicly with nosniff', async () => {
    const fd = new FormData();
    fd.append('file', new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'brand.png', { type: 'image/png' }));
    const uploadRes = await admin.send('/api/admin/media/upload', { method: 'POST', body: fd });
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as { url: string; contentType: string };
    expect(uploaded.url).toMatch(/^\/api\/catalog\/media\/logo_[a-f0-9]+\.png$/);

    const svgFd = new FormData();
    svgFd.append('file', new File(['<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>'], 'brand.svg', { type: 'image/svg+xml' }));
    const svgUploadRes = await admin.send('/api/admin/media/upload', { method: 'POST', body: svgFd });
    expect(svgUploadRes.status).toBe(201);
    const uploadedSvg = (await svgUploadRes.json()) as { url: string; contentType: string };
    expect(uploadedSvg.url).toMatch(/^\/api\/catalog\/media\/logo_[a-f0-9]+\.svg$/);
    expect(uploadedSvg.contentType).toBe('image/svg+xml');

    const fallbackSvgFd = new FormData();
    fallbackSvgFd.append('file', new File(['<svg viewBox="0 0 16 16"><rect width="16" height="16"/></svg>'], 'win.svg', { type: '' }));
    const fallbackSvgRes = await admin.send('/api/admin/media/upload', { method: 'POST', body: fallbackSvgFd });
    expect(fallbackSvgRes.status).toBe(201);
    const fallbackSvg = (await fallbackSvgRes.json()) as { url: string; contentType: string };
    expect(fallbackSvg.url).toMatch(/^\/api\/catalog\/media\/logo_[a-f0-9]+\.svg$/);

    for (const [name, content, type] of [
      ['bad-script.svg', '<svg><script>alert(1)</script></svg>', 'image/svg+xml'],
      ['bad-onload.svg', '<svg onload="alert(1)"></svg>', 'image/svg+xml'],
      ['bad-ext.svg', '<svg><use href="https://evil.com/x.svg#i"/></svg>', 'image/svg+xml'],
      ['note.txt', 'hello', 'text/plain'],
    ]) {
      const badFd = new FormData();
      badFd.append('file', new File([content], name, { type }));
      expect((await admin.send('/api/admin/media/upload', { method: 'POST', body: badFd })).status).toBe(400);
    }

    const served = await send(ctx, uploaded.url);
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/png');
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const servedSvg = await send(ctx, uploadedSvg.url);
    expect(servedSvg.status).toBe(200);
    expect(servedSvg.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(servedSvg.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(servedSvg.headers.get('Content-Security-Policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(await servedSvg.text()).toContain('xmlns="http://www.w3.org/2000/svg"');

    expect((await send(ctx, '/api/catalog/media/tickets_secret.png')).status).toBe(404);
    expect((await send(ctx, '/api/catalog/media/..%2Ftickets%2Fsecret.png')).status).toBe(404);

    const catUpdate = await admin.sendJson('PUT', '/api/admin/categories/cat_ai', { logoUrl: uploadedSvg.url });
    expect(catUpdate.status).toBe(200);
    const pubCats = (await (await send(ctx, '/api/catalog/categories')).json()) as {
      categories: Array<{ id: string; logoUrl: string }>;
    };
    expect(pubCats.categories.find((c) => c.id === 'cat_ai')?.logoUrl).toBe(uploadedSvg.url);

    const prodCreate = await admin.sendJson('POST', '/api/admin/products', {
      categoryId: 'cat_ai',
      slug: 'svg-logo-product',
      name: 'SVG Logo Product',
      logoUrl: fallbackSvg.url,
      fulfillmentMode: 'manual',
      pricingMode: 'fixed',
      costVnd: 10000,
      priceVnd: 20000,
    });
    expect(prodCreate.status).toBe(201);
    const pubProd = (await (await send(ctx, '/api/catalog/products/svg-logo-product')).json()) as {
      product: { logoUrl: string };
    };
    expect(pubProd.product.logoUrl).toBe(fallbackSvg.url);
  });

  it('supports product variants with per-variant pricing and warranty snapshot in orders', async () => {
    const createRes = await admin.sendJson('POST', '/api/admin/products', {
      categoryId: 'cat_ai',
      slug: 'variant-test-pkg',
      name: 'AI Pro Package',
      logoUrl: 'https://example.com/ai-logo.png',
      fulfillmentMode: 'manual',
      pricingMode: 'fixed',
      costVnd: 100000,
      priceVnd: 199000,
      warrantyType: 'days',
      warrantyDuration: 7,
      variants: [
        {
          name: 'BH 1 Tuần',
          priceVnd: 199000,
          costVnd: 100000,
          warrantyType: 'days',
          warrantyDuration: 7,
          isDefault: true,
          isActive: true,
        },
        {
          name: 'BH 1 Tháng',
          priceVnd: 299000,
          costVnd: 150000,
          warrantyType: 'months',
          warrantyDuration: 1,
          isDefault: false,
          isActive: true,
        },
      ],
    });
    expect(createRes.status).toBe(201);
    const { id: prodId } = (await createRes.json()) as { id: string };

    const pubRes = await send(ctx, '/api/catalog/products/variant-test-pkg');
    expect(pubRes.status).toBe(200);
    const rawPub = await pubRes.text();
    expect(rawPub).not.toContain('costVnd');
    const pubData = JSON.parse(rawPub) as {
      product: {
        logoUrl: string;
        variants: Array<{ id: string; name: string; priceVnd: number; warrantyType: string; warrantyDuration: number }>;
      };
    };
    expect(pubData.product.logoUrl).toBe('https://example.com/ai-logo.png');
    expect(pubData.product.variants).toHaveLength(2);
    const monthVariant = pubData.product.variants.find((v) => v.name === 'BH 1 Tháng')!;
    expect(monthVariant.priceVnd).toBe(299000);

    await ctx.env.DB.prepare(
      'INSERT OR REPLACE INTO wallets (user_id, balance_vnd, created_at, updated_at) VALUES (?1, 500000, ?2, ?2)',
    )
      .bind('usr_1', Date.now())
      .run();
    const customer = new Browser(ctx);
    await customer.signIn(hub, 'usr_1');

    const badVarOrder = await customer.sendJson('POST', '/api/orders', {
      items: [{ productId: prodId, variantId: 'var_nonexistent', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'bad_variant_ord_1',
    });
    expect(badVarOrder.status).toBe(400);

    const okOrder = await customer.sendJson('POST', '/api/orders', {
      items: [{ productId: prodId, variantId: monthVariant.id, quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'good_variant_ord_1',
    });
    expect(okOrder.status).toBe(201);
    const { order } = (await okOrder.json()) as {
      order: {
        id: string;
        totalVnd: number;
        items: Array<{ id: string; productName: string; variantId: string; variantName: string; warrantyType: string; warrantyDuration: number }>;
      };
    };
    expect(order.totalVnd).toBe(299000);
    expect(order.items[0]).toMatchObject({
      productName: 'AI Pro Package (BH 1 Tháng)',
      variantId: monthVariant.id,
      variantName: 'BH 1 Tháng',
      warrantyType: 'months',
      warrantyDuration: 1,
    });
  });

  it('encrypts Telegram alert bot token, detects chats, sends test message, and honors enable switch', async () => {
    const botToken = '123456789:ABCDEFGHijklmnopqrstuvwxyz_12345';
    const telegramCalls: Array<{ url: string; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.telegram.org/')) {
        telegramCalls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
        if (url.endsWith('/getMe')) {
          return new Response(JSON.stringify({ ok: true, result: { username: 'tiemdigital_alert_bot', first_name: 'TD Alert' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/getUpdates')) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: [{ message: { chat: { id: -100999888777, type: 'supergroup', title: 'TD Admin Alerts' } } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/sendMessage')) {
          return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return hub.fetch(input as Request, init);
    }) as typeof fetch;

    const saveRes = await admin.sendJson('PUT', '/api/admin/settings', {
      defaultMarginPct: 15,
      usdVndRate: 25500,
      idrVndRate: 1.65,
      minTopupVnd: 10000,
      maxTopupVnd: 5000000,
      telegramAlertsEnabled: true,
      telegramBotToken: botToken,
      telegramChatId: '-100999888777',
    });
    expect(saveRes.status).toBe(200);
    const savedRaw = await saveRes.text();
    expect(savedRaw).not.toContain(botToken);

    const dbRow = await ctx.env.DB.prepare(
      `SELECT value_json, is_encrypted FROM system_settings WHERE key = 'alerts.telegram_bot_token'`,
    ).first<{ value_json: string; is_encrypted: number }>();
    expect(dbRow?.is_encrypted).toBe(1);
    expect(dbRow?.value_json).not.toContain(botToken);

    const detectRes = await admin.sendJson('POST', '/api/admin/settings/telegram/detect-chat', {});
    expect(detectRes.status).toBe(200);
    expect(await detectRes.json()).toMatchObject({
      ok: true,
      botUsername: 'tiemdigital_alert_bot',
      chats: [{ id: '-100999888777', type: 'supergroup', title: 'TD Admin Alerts' }],
    });

    const testRes = await admin.sendJson('POST', '/api/admin/settings/telegram/test', {});
    expect(testRes.status).toBe(200);
    expect(await testRes.json()).toMatchObject({ ok: true, botUsername: 'tiemdigital_alert_bot' });

    setAlertTransport(null);
    telegramCalls.length = 0;
    await sendAdminTelegramAlert(ctx.env, '[TEST] Live alert check');
    expect(telegramCalls.some((c) => c.url.endsWith(`/bot${botToken}/sendMessage`))).toBe(true);

    await admin.sendJson('PUT', '/api/admin/settings', {
      defaultMarginPct: 15,
      usdVndRate: 25500,
      idrVndRate: 1.65,
      minTopupVnd: 10000,
      maxTopupVnd: 5000000,
      telegramAlertsEnabled: false,
    });
    telegramCalls.length = 0;
    await sendAdminTelegramAlert(ctx.env, '[TEST] Should be skipped');
    expect(telegramCalls).toHaveLength(0);
  });

  it('aggregates all active supplier catalogs, supports product creation with primary/backup offers, and handles FK-safe updates', async () => {
    await ctx.env.DB.prepare('UPDATE suppliers SET is_active = 0').run();
    await ctx.seedSupplier({ id: 'sup_cat_a', code: 'cata', adapterKey: 'storebat' });
    await ctx.seedSupplier({ id: 'sup_cat_b', code: 'catb', adapterKey: 'aitools' });
    await ctx.seedSupplier({ id: 'sup_cat_bad', code: 'catbad', adapterKey: 'bitestore_missing' });
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET base_url = 'https://cata.test', name = 'Cat A USD' WHERE id = 'sup_cat_a'`,
    ).run();
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET base_url = 'https://catb.test', name = 'Cat B VND' WHERE id = 'sup_cat_b'`,
    ).run();
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET base_url = 'https://bad.test', name = 'Broken Sup', adapter_key = 'storebat' WHERE id = 'sup_cat_bad'`,
    ).run();

    let supAStock = 12;
    let supBStock = 5;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://cata.test')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                id: 'a_1',
                name: 'Original Supplier ChatGPT',
                short_description: 'Short desc from A',
                description: 'Full description from A',
                price: { amount: 2.5, currency: 'USD' },
                stock: supAStock,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://catb.test')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                id: 'b_1',
                name: 'Backup ChatGPT VND',
                price_vnd: 68000,
                price_usd: 2.65,
                stock: supBStock,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://bad.test')) {
        return new Response(JSON.stringify({ error: 'boom' }), { status: 500 });
      }
      return hub.fetch(input as Request, init);
    }) as typeof fetch;

    const catRes = await admin.send('/api/admin/suppliers/catalog');
    expect(catRes.status).toBe(200);
    const catData = (await catRes.json()) as {
      totalSuppliers: number;
      succeededSuppliers: number;
      failedSuppliers: Array<{ supplierId: string }>;
      items: Array<{
        supplierId: string;
        externalProductId: string;
        name: string;
        costVnd: number;
        originalPrice: number;
        currency: string;
        originalPriceUsd: number | null;
        stockCount: number | null;
        description: string;
      }>;
    };
    expect(catData.totalSuppliers).toBe(3);
    expect(catData.succeededSuppliers).toBe(2);
    expect(catData.failedSuppliers).toHaveLength(1);
    expect(catData.failedSuppliers[0].supplierId).toBe('sup_cat_bad');
    const itemA = catData.items.find((i) => i.externalProductId === 'a_1')!;
    expect(itemA).toMatchObject({
      supplierId: 'sup_cat_a',
      originalPrice: 2.5,
      currency: 'USD',
      originalPriceUsd: 2.5,
      stockCount: 12,
      description: 'Full description from A',
    });
    const itemB = catData.items.find((i) => i.externalProductId === 'b_1')!;
    expect(itemB).toMatchObject({
      supplierId: 'sup_cat_b',
      costVnd: 68000,
      originalPrice: 2.65,
      currency: 'USD',
      originalPriceUsd: 2.65,
      stockCount: 5,
    });

    const createRes = await admin.sendJson('POST', '/api/admin/products', {
      categoryId: 'cat_ai',
      slug: 'linked-chatgpt-custom',
      name: 'ChatGPT Custom Display Name',
      description: 'Admin edited full desc',
      fulfillmentMode: 'supplier',
      pricingMode: 'fixed',
      costVnd: itemA.costVnd,
      priceVnd: 99000,
      offers: [
        {
          supplierId: 'sup_cat_a',
          externalProductId: 'a_1',
          externalProductName: itemA.name,
          priority: 1,
          costVnd: itemA.costVnd,
          originalPrice: itemA.originalPrice,
          originalCurrency: itemA.currency,
          stockCount: itemA.stockCount,
          isActive: true,
        },
        {
          supplierId: 'sup_cat_b',
          externalProductId: 'b_1',
          externalProductName: itemB.name,
          priority: 2,
          costVnd: itemB.costVnd,
          originalPrice: itemB.originalPrice,
          originalCurrency: itemB.currency,
          stockCount: itemB.stockCount,
          isActive: true,
        },
      ],
    });
    expect(createRes.status).toBe(201);
    const { id: prodId } = (await createRes.json()) as { id: string };

    const adminProdsRes = await admin.send('/api/admin/products');
    const adminProds = (await adminProdsRes.json()) as {
      pricingConfig: { defaultMarginPct: number; usdVndRate: number };
      products: Array<{
        id: string;
        name: string;
        offers: Array<{
          id: string;
          supplierId: string;
          externalProductName: string;
          originalPrice: number | null;
          originalCurrency: string | null;
          stockCount: number | null;
          priority: number;
        }>;
      }>;
    };
    expect(adminProds.pricingConfig.defaultMarginPct).toBe(15);
    const createdProd = adminProds.products.find((p) => p.id === prodId)!;
    expect(createdProd.name).toBe('ChatGPT Custom Display Name');
    expect('shortDescription' in createdProd).toBe(false);
    expect(createdProd.offers).toHaveLength(2);
    expect(createdProd.offers[0]).toMatchObject({
      externalProductName: 'Original Supplier ChatGPT',
      originalPrice: 2.5,
      originalCurrency: 'USD',
      stockCount: 12,
      priority: 1,
    });

    const pubRaw = await (await send(ctx, '/api/catalog/products')).text();
    expect(pubRaw).not.toContain('originalPrice');
    expect(pubRaw).not.toContain('sup_cat_a');
    expect(pubRaw).not.toContain('stockCount');
    const pubJson = JSON.parse(pubRaw) as { products: Array<{ id: string; inStock: boolean }> };
    const pubCreated = pubJson.products.find((p) => p.id === prodId)!;
    expect(pubCreated.inStock).toBe(true);
    expect('shortDescription' in pubCreated).toBe(false);

    const searchByDescRes = await send(ctx, '/api/catalog/products?q=Admin%20edited%20full%20desc');
    expect(searchByDescRes.status).toBe(200);
    const searchByDesc = (await searchByDescRes.json()) as { products: Array<{ id: string }> };
    expect(searchByDesc.products.some((p) => p.id === prodId)).toBe(true);

    const now = Date.now();
    await ctx.env.DB.prepare(
      `INSERT INTO orders (id, order_code, user_id, status, payment_method, payment_status, total_vnd, idempotency_key, created_at, updated_at)
       VALUES ('ord_fk_1', 'TD-FK1', 'usr_1', 'delivered', 'wallet', 'paid', 99000, 'fk_1', ?1, ?1)`,
    )
      .bind(now)
      .run();
    await ctx.env.DB.prepare(
      `INSERT INTO order_items (id, order_id, product_id, product_name, fulfillment_mode, quantity, delivered_quantity, unit_price_vnd, unit_cost_vnd, warranty_type, warranty_duration, created_at, updated_at)
       VALUES ('oi_fk_1', 'ord_fk_1', ?1, 'ChatGPT Custom', 'supplier', 1, 1, 99000, 63750, 'none', 0, ?2, ?2)`,
    )
      .bind(prodId, now)
      .run();
    await ctx.env.DB.prepare(
      `INSERT INTO supplier_purchases (id, order_id, order_item_id, offer_id, supplier_id, purchase_key, external_product_id, quantity_requested, quantity_delivered, unit_cost_vnd, total_cost_vnd, status, created_at, updated_at)
       VALUES ('pur_fk_1', 'ord_fk_1', 'oi_fk_1', ?1, 'sup_cat_b', 'pk_fk_1', 'b_1', 1, 1, 68000, 68000, 'succeeded', ?2, ?2)`,
    )
      .bind(createdProd.offers[1].id, now)
      .run();

    const delOfferRes = await admin.send(
      `/api/admin/products/${prodId}/offers/${createdProd.offers[1].id}`,
      { method: 'DELETE' },
    );
    expect(delOfferRes.status).toBe(200);
    const nullified = await ctx.env.DB.prepare(
      'SELECT offer_id FROM supplier_purchases WHERE id = ?1',
    )
      .bind('pur_fk_1')
      .first<{ offer_id: string | null }>();
    expect(nullified?.offer_id).toBeNull();

    supAStock = 0;
    const syncOos = await admin.sendJson('POST', `/api/admin/products/${prodId}/sync-offers`, {});
    expect(syncOos.status).toBe(200);
    const pubAfterOos = (await (await send(ctx, '/api/catalog/products')).json()) as {
      products: Array<{ id: string; inStock: boolean; saleStatus: string }>;
    };
    expect(pubAfterOos.products.find((p) => p.id === prodId)).toMatchObject({
      saleStatus: 'out_of_stock',
      inStock: false,
    });

    supBStock = 4;
    const addBackupRes = await admin.sendJson('POST', `/api/admin/products/${prodId}/offers`, {
      supplierId: 'sup_cat_b',
      externalProductId: 'b_1',
      externalProductName: 'Backup ChatGPT VND',
      priority: 2,
      costVnd: 68000,
      originalPrice: 2.65,
      originalCurrency: 'USD',
      stockCount: 4,
      isActive: true,
    });
    expect(addBackupRes.status).toBe(201);
    expect(await addBackupRes.json()).toMatchObject({ ok: true, reopened: true });
    const pubAfterBackup = (await (await send(ctx, '/api/catalog/products')).json()) as {
      products: Array<{ id: string; inStock: boolean; saleStatus: string }>;
    };
    expect(pubAfterBackup.products.find((p) => p.id === prodId)).toMatchObject({
      saleStatus: 'active',
      inStock: true,
    });
  });

  it('syncs supplier balances in parallel, preserves old balance on error, and excludes unsynced/unsupported from dashboard low-balance alerts', async () => {
    const encKey = await encryptSecret('dummy-key', ctx.env.DELIVERY_KEY);
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET api_key_encrypted = ?1, balance_vnd = 0, last_synced_at = NULL, is_active = 0`,
    )
      .bind(encKey)
      .run();

    await ctx.env.DB.prepare(
      `UPDATE suppliers SET is_active = 1, base_url = 'https://vnd.sup.test', balance_vnd = 0, low_balance_threshold_vnd = 200000, last_synced_at = NULL WHERE code = 'aitools'`,
    ).run();
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET is_active = 1, base_url = 'https://usd.sup.test', balance_vnd = 0, low_balance_threshold_vnd = 200000, last_synced_at = NULL WHERE code = 'bite'`,
    ).run();
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET is_active = 1, base_url = 'https://fail.sup.test', balance_vnd = 0, low_balance_threshold_vnd = 200000, last_synced_at = NULL WHERE code = 'storebat'`,
    ).run();
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET is_active = 1, base_url = 'https://cdm.sup.test', balance_vnd = 0, low_balance_threshold_vnd = 200000, last_synced_at = NULL WHERE code = 'chodaumoi'`,
    ).run();

    const dashBefore = (await (await admin.send('/api/admin/dashboard?period=week')).json()) as {
      summary: { totalSupplierBalanceVnd: number; lowBalanceSuppliers: number };
    };
    expect(dashBefore.summary.totalSupplierBalanceVnd).toBe(0);
    expect(dashBefore.summary.lowBalanceSuppliers).toBe(0);

    let failMode = false;
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.startsWith('http://hub.test') || url.includes('/id/')) {
        return hub.fetch(input as RequestInfo | URL, init);
      }
      if (url.includes('vnd.sup.test')) {
        return Response.json({ balance_vnd: 120_000 });
      }
      if (url.includes('usd.sup.test')) {
        return Response.json({ data: { balance: '$10.00' } });
      }
      if (url.includes('fail.sup.test')) {
        if (failMode) {
          return Response.json({ message: 'gateway down' }, { status: 502 });
        }
        return Response.json({ balance: 20, currency: 'USD' });
      }
      return Response.json({}, { status: 404 });
    }) as typeof fetch;

    const firstSync = await admin.sendJson('POST', '/api/admin/suppliers/sync-balances', {});
    expect(firstSync.status).toBe(200);
    const firstJson = (await firstSync.json()) as {
      syncedBalances: number;
      failedBalances: number;
      unsupportedBalances: number;
    };
    expect(firstJson).toMatchObject({
      syncedBalances: 3,
      failedBalances: 0,
      unsupportedBalances: 1,
    });

    failMode = true;
    const secondSync = await admin.sendJson('POST', '/api/admin/suppliers/sync-balances', {});
    expect(secondSync.status).toBe(200);
    const secondJson = (await secondSync.json()) as {
      syncedBalances: number;
      failedBalances: number;
      unsupportedBalances: number;
    };
    expect(secondJson).toMatchObject({
      syncedBalances: 2,
      failedBalances: 1,
      unsupportedBalances: 1,
    });

    const listJson = (await (await admin.send('/api/admin/suppliers')).json()) as {
      usdVndRate: number;
      idrVndRate: number;
      suppliers: Array<{
        id: string;
        code: string;
        balanceVnd: number;
        balanceOriginal: number | null;
        balanceCurrency: string | null;
        balanceError: string | null;
        supportsBalance: boolean;
      }>;
    };
    expect(listJson.usdVndRate).toBe(25_500);
    expect(listJson.idrVndRate).toBe(1.65);
    expect(listJson.suppliers.slice(0, 3).map((s) => s.code)).toEqual([
      'storebat',
      'bite',
      'aitools',
    ]);
    expect(listJson.suppliers.findIndex((s) => s.code === 'chodaumoi')).toBeGreaterThan(
      listJson.suppliers.findIndex((s) => s.code === 'aitools'),
    );

    const aitools = listJson.suppliers.find((s) => s.code === 'aitools')!;
    const bite = listJson.suppliers.find((s) => s.code === 'bite')!;
    const storebat = listJson.suppliers.find((s) => s.code === 'storebat')!;
    const chodaumoi = listJson.suppliers.find((s) => s.code === 'chodaumoi')!;

    expect(aitools).toMatchObject({
      balanceVnd: 120_000,
      balanceOriginal: 120_000,
      balanceCurrency: 'VND',
      balanceError: null,
      supportsBalance: true,
    });
    expect(bite).toMatchObject({
      balanceVnd: 255_000,
      balanceOriginal: 10,
      balanceCurrency: 'USD',
      balanceError: null,
      supportsBalance: true,
    });
    expect(storebat.balanceVnd).toBe(510_000);
    expect(storebat.balanceOriginal).toBe(20);
    expect(storebat.balanceCurrency).toBe('USD');
    expect(storebat.balanceError).toContain('HTTP 502');
    expect(chodaumoi).toMatchObject({
      balanceVnd: 0,
      balanceOriginal: null,
      balanceCurrency: null,
      balanceError: null,
      supportsBalance: false,
    });

    const singleRes = await admin.sendJson('POST', `/api/admin/suppliers/${chodaumoi.id}/sync`, {});
    expect(singleRes.status).toBe(200);
    expect(await singleRes.json()).toMatchObject({ ok: true, unsupported: true });

    const dashAfter = (await (await admin.send('/api/admin/dashboard?period=week')).json()) as {
      summary: { totalSupplierBalanceVnd: number; lowBalanceSuppliers: number };
    };
    expect(dashAfter.summary.totalSupplierBalanceVnd).toBe(120_000 + 255_000 + 510_000);
    expect(dashAfter.summary.lowBalanceSuppliers).toBe(1);
  });
});
