import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerBuiltinAdapters } from '../workers/suppliers/adapters/builtin.ts';
import { decryptSecret, encryptSecret } from '../workers/lib/crypto.ts';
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
});
