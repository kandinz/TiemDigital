import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestContext } from './helpers/testEnv.ts';
import { registerBuiltinAdapters } from '../workers/suppliers/adapters/builtin.ts';
import { joinSupplierUrl } from '../workers/suppliers/adapters/http.ts';
import { getSupplierAdapter, listRegisteredAdapters } from '../workers/suppliers/registry.ts';
import { createOrder } from '../workers/services/orders.ts';
import { pollPendingSupplierPurchases } from '../workers/services/suppliers.ts';
import { creditWalletAtomic } from '../workers/services/wallet.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('22 Built-in Supplier Adapters & Deterministic purchaseKey', () => {
  it('registers all 22 real supplier adapters with proper capability groups', () => {
    registerBuiltinAdapters();
    const list = listRegisteredAdapters();
    expect(list).toHaveLength(22);
    expect(getSupplierAdapter('aitools')?.capabilityGroup).toBe('key_and_lookup');
    expect(getSupplierAdapter('aitoolify')?.capabilityGroup).toBe('key_and_lookup');
    expect(getSupplierAdapter('apisieure68')?.capabilityGroup).toBe('key_and_lookup');
    expect(getSupplierAdapter('phuongai')?.capabilityGroup).toBe('key_and_lookup');
    expect(getSupplierAdapter('chipitishop')?.capabilityGroup).toBe('key_and_lookup');
    expect(getSupplierAdapter('chodaumoi')?.hasHistoryApi).toBe(false);
    expect(getSupplierAdapter('aiverse')?.capabilityGroup).toBe('no_key_no_lookup');
  });

  it('sends correct auth headers for digitalcore (Api-Key) and fishymarket (Bearer)', async () => {
    registerBuiltinAdapters();
    const capturedHeaders: Record<string, Headers> = {};
    globalThis.fetch = vi.fn(async (url, init) => {
      const s = String(url);
      const headers = new Headers(init?.headers);
      if (s.includes('digitalcore.test')) capturedHeaders.digitalcore = headers;
      if (s.includes('fishy.test')) capturedHeaders.fishymarket = headers;
      return new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await getSupplierAdapter('digitalcore')!.listCatalog!({
      baseUrl: 'https://digitalcore.test',
      apiKey: 'dc-key',
    });
    expect(capturedHeaders.digitalcore.get('Api-Key')).toBe('dc-key');

    await getSupplierAdapter('fishymarket')!.listCatalog!({
      baseUrl: 'https://fishy.test',
      apiKey: 'fm-key',
    });
    expect(capturedHeaders.fishymarket.get('Authorization')).toBe('Bearer fm-key');
  });

  it('sends deterministic purchaseKey (never random UUID) for key-supporting adapters', async () => {
    registerBuiltinAdapters();
    const captured: Array<{ key: string; headers: Headers; body: Record<string, unknown> }> = [];

    globalThis.fetch = vi.fn(async (_url, init) => {
      const headers = new Headers(init?.headers);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      captured.push({ key: String(_url), headers, body });
      return new Response(
        JSON.stringify({
          order_code: 'ORD-MOCK',
          status: 'completed',
          accounts: ['acc@mail.com|pw'],
          total_price: 40000,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const checks: Array<{ adapterKey: string; check: (h: Headers, b: Record<string, unknown>, pk: string) => void }> = [
      { adapterKey: 'aitools', check: (h, _b, pk) => expect(h.get('Idempotency-Key')).toBe(pk) },
      { adapterKey: 'kaigubai', check: (_h, b, pk) => expect(b.partner_ref).toBe(pk) },
      { adapterKey: 'fatcatstore', check: (_h, b, pk) => expect(b.request_id).toBe(pk) },
      { adapterKey: 'tdsreseller', check: (_h, b, pk) => expect(b.idempotency_key).toBe(pk) },
      { adapterKey: 'daiphuc', check: (h, _b, pk) => expect(h.get('Idempotency-Key')).toBe(pk) },
      { adapterKey: 'pandoradigital', check: (h, _b, pk) => expect(h.get('Idempotency-Key')).toBe(pk) },
      { adapterKey: 'apisieure68', check: (h, _b, pk) => expect(h.get('Idempotency-Key')).toBe(pk) },
      { adapterKey: 'phuongai', check: (h, _b, pk) => expect(h.get('Idempotency-Key')).toBe(pk) },
      { adapterKey: 'chipitishop', check: (_h, b, pk) => expect(b.requestId).toBe(pk) },
    ];

    for (const item of checks) {
      captured.length = 0;
      const adapter = getSupplierAdapter(item.adapterKey)!;
      const pk = `td_stable_key_${item.adapterKey}`;
      await adapter.createOrder(
        { baseUrl: 'https://api.supplier.test', apiKey: 'secret-key' },
        { purchaseKey: pk, externalProductId: '123', quantity: 1, maxUnitCostVnd: 100_000 },
      );
      expect(captured).toHaveLength(1);
      item.check(captured[0].headers, captured[0].body, pk);
    }
  });

  it('immediately escalates chodaumoi timeout to escalated_ticket because it has no history API', async () => {
    const ctx = createTestContext();
    registerBuiltinAdapters();
    await ctx.seedUser({ id: 'u1', username: 'u1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 100_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's',
      idempotencyKey: 'cdm_seed',
    });
    await ctx.seedSupplier({
      id: 'sup_cdm',
      code: 'chodaumoi',
      adapterKey: 'chodaumoi',
      capabilityGroup: 'no_key_with_lookup',
    });
    await ctx.seedOffer({
      id: 'off_cdm',
      productId: 'prod_capcut_pro',
      supplierId: 'sup_cdm',
      externalProductId: 'p1',
      priority: 1,
      costVnd: 40_000,
    });

    globalThis.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (s.includes('/products')) {
        return new Response(JSON.stringify({ products: [{ id: 'p1', name: 'CapCut', price_vnd: 40000, stock: 5 }] }), { status: 200 });
      }
      throw new Error('Network reset after request sent');
    }) as typeof fetch;

    await createOrder(ctx.env, {
      userId: 'u1',
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'cdm_timeout_1',
    });

    const purchase = await ctx.env.DB.prepare('SELECT status FROM supplier_purchases').first<{ status: string }>();
    expect(purchase?.status).toBe('escalated_ticket');
    const ticket = await ctx.env.DB.prepare(`SELECT category, status FROM tickets WHERE category = 'fulfillment_issue'`).first<{ category: string; status: string }>();
    expect(ticket?.status).toBe('open');
    expect(ctx.alerts.some((a) => a.includes('SỰ CỐ NCC · CẦN KIỂM TRA THỦ CÔNG'))).toBe(true);
  });

  it('pollPendingSupplierPurchases finishes processing order and updates parent order status to delivered', async () => {
    const ctx = createTestContext();
    registerBuiltinAdapters();
    await ctx.seedUser({ id: 'u1', username: 'u1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 100_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's',
      idempotencyKey: 'poll_seed',
    });
    await ctx.seedSupplier({
      id: 'sup_ai',
      code: 'aitools',
      adapterKey: 'aitools',
      capabilityGroup: 'key_and_lookup',
    });
    await ctx.seedOffer({
      id: 'off_ai',
      productId: 'prod_capcut_pro',
      supplierId: 'sup_ai',
      externalProductId: 'p1',
      priority: 1,
      costVnd: 40_000,
    });

    let phase: 'order' | 'poll' = 'order';
    globalThis.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (s.includes('/products')) {
        return new Response(JSON.stringify({ products: [{ id: 'p1', name: 'CapCut', price: { amount: 40000, currency: 'VND' }, availability: { available: 5 } }] }), { status: 200 });
      }
      if (s.includes('/balance')) {
        return new Response(JSON.stringify({ balanceVnd: 500000 }), { status: 200 });
      }
      if (phase === 'order') {
        return new Response(JSON.stringify({ order_code: 'ASYNC-99', status: 'processing' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ order_code: 'ASYNC-99', status: 'completed', accounts: ['delivered@mail.com|ok'], total_price: 40000 }),
        { status: 200 },
      );
    }) as typeof fetch;

    const created = await createOrder(ctx.env, {
      userId: 'u1',
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'poll_ord_1',
      nowMs: 1_000_000,
    });
    expect(created.order?.status).toBe('preparing');

    phase = 'poll';
    const polled = await pollPendingSupplierPurchases(ctx.env, 1_000_000 + 2 * 60 * 1000);
    expect(polled.completed).toBe(1);

    const updatedOrder = await ctx.env.DB.prepare('SELECT status, cost_total_vnd FROM orders WHERE id = ?1')
      .bind(created.order!.id)
      .first<{ status: string; cost_total_vnd: number }>();
    expect(updatedOrder?.status).toBe('delivered');
    expect(updatedOrder?.cost_total_vnd).toBe(40_000);
  });

  it('parses supplier wallet balances across nested shapes, formatted currencies, dual fields, and edge cases', async () => {
    registerBuiltinAdapters();

    const mockJson = (payload: unknown) => {
      globalThis.fetch = vi.fn(async () =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ) as typeof fetch;
    };

    const rateCtx = { baseUrl: 'https://sup.test', apiKey: 'k', usdVndRate: 25_000, idrVndRate: 2 };

    mockJson({ balanceVnd: 250000 });
    expect(await getSupplierAdapter('aitools')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 250_000,
      originalBalance: 250_000,
      currency: 'VND',
    });

    mockJson({ data: { user: { balance: '$12.50' } } });
    expect(await getSupplierAdapter('bite')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 312_500,
      originalBalance: 12.5,
      currency: 'USD',
    });

    mockJson({ data: { wallet: { available: '1,250.50' }, currency: 'USD' } });
    expect(await getSupplierAdapter('storebat')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 31_262_500,
      originalBalance: 1250.5,
      currency: 'USD',
    });

    mockJson({ balance: { amount: '500.000₫' } });
    expect(await getSupplierAdapter('aitools')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 500_000,
      originalBalance: 500_000,
      currency: 'VND',
    });

    mockJson({ balance: 'Rp 150.000' });
    expect(await getSupplierAdapter('prastyaneki')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 300_000,
      originalBalance: 150_000,
      currency: 'IDR',
    });

    mockJson({ wallet: { available: '25.75 USDT' } });
    expect(await getSupplierAdapter('prodseller')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 643_750,
      originalBalance: 25.75,
      currency: 'USDT',
    });

    mockJson({ balance: 0, currency: 'USD' });
    expect(await getSupplierAdapter('bite')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 0,
      originalBalance: 0,
      currency: 'USD',
    });

    mockJson({ balance_vnd: 500000, balance_usd: 20 });
    expect(await getSupplierAdapter('aitools')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: 500_000,
      originalBalance: 20,
      currency: 'USD',
    });

    mockJson({ success: false, message: 'Invalid API key' });
    expect(await getSupplierAdapter('aitools')!.getBalance(rateCtx)).toEqual({
      ok: false,
      balanceVnd: 0,
      error: 'Invalid API key',
    });

    mockJson({ data: { username: 'shop' } });
    const missing = await getSupplierAdapter('aitools')!.getBalance(rateCtx);
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('Balance field not found');

    expect(await getSupplierAdapter('chodaumoi')!.getBalance(rateCtx)).toEqual({
      ok: true,
      balanceVnd: Number.MAX_SAFE_INTEGER,
      originalBalance: null,
      currency: null,
      unsupported: true,
    });

    let capturedInit: RequestInit | undefined;
    globalThis.fetch = vi.fn(async (_url, init) => {
      capturedInit = init;
      return new Response(JSON.stringify({ balance: 120000 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const hyleBal = await getSupplierAdapter('hylehubstore')!.getBalance(rateCtx);
    expect(hyleBal).toEqual({
      ok: true,
      balanceVnd: 120_000,
      originalBalance: 120_000,
      currency: 'VND',
    });
    expect(capturedInit?.method).toBe('POST');
    expect(capturedInit?.body).toBe('{}');
    expect(new Headers(capturedInit?.headers).get('Content-Type')).toBe('application/json');
  });

  it('supports aitoolify Reseller API v1 balance, catalog, order, and order status lookup', async () => {
    registerBuiltinAdapters();
    const adapter = getSupplierAdapter('aitoolify')!;
    const ctx = {
      baseUrl: 'https://bot.aitoolifystudio.io/api/reseller/v1',
      apiKey: 'fake-test-key',
      usdVndRate: 25_000,
    };

    expect(joinSupplierUrl('https://bot.aitoolifystudio.io', '/api/reseller/v1/balance')).toBe(
      'https://bot.aitoolifystudio.io/api/reseller/v1/balance',
    );
    expect(
      joinSupplierUrl('https://bot.aitoolifystudio.io/api/reseller/v1', '/api/reseller/v1/balance'),
    ).toBe('https://bot.aitoolifystudio.io/api/reseller/v1/balance');

    const calls: Array<{ url: string; auth: string | null; body: Record<string, unknown> | null }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, auth: headers.get('Authorization'), body });

      if (url.endsWith('/api/reseller/v1/balance')) {
        return Response.json({ success: true, balance: 3.11, currency: 'USDT' });
      }
      if (url.endsWith('/api/reseller/v1/products')) {
        return Response.json({
          success: true,
          products: [
            {
              id: 42,
              name: 'Discounted Reseller Item',
              description: 'Account ready',
              price_usdt: 7.5,
              your_cost: 6.0,
              stock_quantity: 14,
              is_unlimited: false,
            },
            {
              id: 58,
              name: 'Unlimited Email Upgrade',
              price_usdt: 10,
              your_cost: 10,
              stock: null,
              stock_quantity: null,
              is_unlimited: true,
              requires_email: true,
            },
            {
              id: 99,
              name: 'Out Of Stock Item',
              price_usdt: 2.0,
              your_cost: 2.0,
              stock: 0,
              stock_quantity: 0,
              is_unlimited: false,
            },
          ],
        });
      }
      if (url.endsWith('/api/reseller/v1/order')) {
        if (body?.customer_email) {
          return Response.json({
            success: true,
            order_ref: 'ORDER-EMAIL-1',
            order_id: 201,
            product_id: 58,
            quantity: 1,
            amount_charged: 10,
            status: 'pending_invite',
            delivered: [],
          });
        }
        return Response.json({
          success: true,
          order_ref: 'ORDER-FAST-1',
          order_id: 200,
          product_id: 42,
          quantity: 2,
          amount_charged: 12.0,
          status: 'completed',
          delivered: ['acc1|pw1', 'acc2|pw2'],
        });
      }
      if (url.endsWith('/api/reseller/v1/order/ORDER-EMAIL-1')) {
        return Response.json({
          success: true,
          order_ref: 'ORDER-EMAIL-1',
          status: 'completed',
          amount_charged: 10,
          delivered: ['invited@example.com'],
        });
      }
      return Response.json({}, { status: 404 });
    }) as typeof fetch;

    const bal = await adapter.getBalance(ctx);
    expect(bal).toEqual({
      ok: true,
      balanceVnd: 77_750,
      originalBalance: 3.11,
      currency: 'USDT',
    });

    const catalog = await adapter.listCatalog!(ctx);
    expect(catalog).toHaveLength(3);
    expect(catalog[0]).toMatchObject({
      externalProductId: '42',
      originalPrice: 6,
      currency: 'USDT',
      costVnd: 150_000,
      stockCount: 14,
      available: true,
    });
    expect(catalog[1]).toMatchObject({
      externalProductId: '58',
      stockCount: null,
      available: true,
    });
    expect(catalog[2]).toMatchObject({
      externalProductId: '99',
      stockCount: 0,
      available: false,
    });

    const fastOrder = await adapter.createOrder(ctx, {
      purchaseKey: 'td_pk_fast',
      externalProductId: '42',
      quantity: 2,
      maxUnitCostVnd: 200_000,
    });
    expect(fastOrder).toMatchObject({
      outcome: 'succeeded',
      supplierOrderId: 'ORDER-FAST-1',
      deliveredPayloads: ['acc1|pw1', 'acc2|pw2'],
      unitCostVnd: 150_000,
      totalCostVnd: 300_000,
    });

    const inviteOrder = await adapter.createOrder(ctx, {
      purchaseKey: 'td_pk_invite',
      externalProductId: '58',
      quantity: 1,
      customerInput: 'buyer@gmail.com',
      maxUnitCostVnd: 300_000,
    });
    expect(inviteOrder).toMatchObject({
      outcome: 'processing',
      supplierOrderId: 'ORDER-EMAIL-1',
    });

    const polled = await adapter.getOrderStatus!(ctx, 'ORDER-EMAIL-1', 'td_pk_invite');
    expect(polled).toMatchObject({
      outcome: 'succeeded',
      supplierOrderId: 'ORDER-EMAIL-1',
      deliveredPayloads: ['invited@example.com'],
      totalCostVnd: 250_000,
    });

    const fastReq = calls.find((c) => c.url.endsWith('/api/reseller/v1/order') && !c.body?.customer_email)!;
    expect(fastReq.auth).toBe('Bearer fake-test-key');
    expect(fastReq.body).toEqual({
      product_id: 42,
      quantity: 2,
      idempotency_key: 'td_pk_fast',
    });
    const inviteReq = calls.find((c) => c.url.endsWith('/api/reseller/v1/order') && c.body?.customer_email)!;
    expect(inviteReq.body).toEqual({
      product_id: 58,
      quantity: 1,
      idempotency_key: 'td_pk_invite',
      customer_email: 'buyer@gmail.com',
    });
    expect(calls.every((c) => c.auth === 'Bearer fake-test-key')).toBe(true);
    expect(calls.every((c) => c.url.startsWith('https://bot.aitoolifystudio.io/api/reseller/v1/'))).toBe(true);
  });
});
