import { afterEach, describe, expect, it } from 'vitest';
import { Browser } from './helpers/client.ts';
import { FakeHub } from './helpers/fakeHub.ts';
import { withLatency } from './helpers/mockD1.ts';
import { createTestContext, type TestContext } from './helpers/testEnv.ts';
import { decryptSecret, encryptSecret } from '../workers/lib/crypto.ts';
import { registerBuiltinAdapters } from '../workers/suppliers/adapters/builtin.ts';
import {
  registerSupplierAdapter,
  type SupplierAdapter,
  type SupplierOrderResult,
} from '../workers/suppliers/registry.ts';
import { createOrder, fulfillOrder } from '../workers/services/orders.ts';
import { pollPendingSupplierPurchases } from '../workers/services/suppliers.ts';
import { creditWalletAtomic } from '../workers/services/wallet.ts';

const MINUTE = 60_000;
const API_KEY = 'SUPPLIER-SECRET-KEY';
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

interface PurchaseRow {
  supplier_id: string;
  supplier_order_id: string | null;
  status: string;
  retry_count: number;
  last_error: string | null;
  raw_summary: string | null;
}

/** Khách `u1` có sẵn tiền, sản phẩm CapCut Pro có hai nguồn: `sup1` trước, `sup2` dự phòng. */
async function setup(
  suppliers: Record<'sup1' | 'sup2', Partial<SupplierAdapter> & Pick<SupplierAdapter, 'createOrder'>>,
): Promise<TestContext> {
  const ctx = createTestContext();
  await ctx.seedUser({ id: 'u1', username: 'u1' });
  await creditWalletAtomic(ctx.env.DB, {
    userId: 'u1',
    amountVnd: 1_000_000,
    entryType: 'admin_credit',
    referenceType: 'test',
    referenceId: 'seed',
    idempotencyKey: 'seed',
  });
  for (const [index, id] of (['sup1', 'sup2'] as const).entries()) {
    await ctx.seedSupplier({ id, code: id, adapterKey: `mock_${id}` });
    await ctx.seedOffer({
      id: `offer_${id}`,
      productId: 'prod_capcut_pro',
      supplierId: id,
      externalProductId: 'capcut',
      priority: index + 1,
      costVnd: 40_000,
    });
    registerSupplierAdapter({
      adapterKey: `mock_${id}`,
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 40_000, stockCount: 5, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 5_000_000 };
      },
      ...suppliers[id],
    });
  }
  return ctx;
}

async function buy(ctx: TestContext, key: string, options: { quantity?: number; nowMs?: number } = {}): Promise<string> {
  const result = await createOrder(ctx.env, {
    userId: 'u1',
    items: [{ productId: 'prod_capcut_pro', quantity: options.quantity ?? 1 }],
    paymentMethod: 'wallet',
    idempotencyKey: key,
    nowMs: options.nowMs,
  });
  expect(result.ok).toBe(true);
  return result.order!.id;
}

async function purchases(ctx: TestContext): Promise<PurchaseRow[]> {
  const rows = await ctx.env.DB.prepare('SELECT * FROM supplier_purchases ORDER BY created_at, rowid').all<PurchaseRow>();
  return rows.results;
}

async function count(ctx: TestContext, table: 'tickets' | 'delivered_items'): Promise<number> {
  const row = await ctx.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).first<{ cnt: number }>();
  return row!.cnt;
}

const delivers = async (): Promise<SupplierOrderResult> => ({ outcome: 'succeeded', deliveredPayloads: ['acc|pass'] });
const rejects = async (): Promise<SupplierOrderResult> => ({ outcome: 'failed', error: 'rejected' });

describe('Retrying delivery never buys the same unit twice', () => {
  it('buys nothing more while a supplier is still processing the first purchase', async () => {
    let backupCalls = 0;
    const ctx = await setup({
      sup1: { createOrder: async () => ({ outcome: 'processing', supplierOrderId: 'A1' }) },
      sup2: {
        createOrder: async () => {
          backupCalls += 1;
          return delivers();
        },
      },
    });
    const orderId = await buy(ctx, 'order_processing');

    expect(await fulfillOrder(ctx.env, orderId)).toBe('preparing');
    expect(backupCalls).toBe(0);
    expect((await purchases(ctx)).map((p) => p.status)).toEqual(['processing']);
    expect(await count(ctx, 'tickets')).toBe(0);
  });

  it('buys only the units that are neither delivered nor pending', async () => {
    const bought: number[] = [];
    let open = false;
    const ctx = await setup({
      sup1: {
        quoteProduct: async () => ({ available: true, costVnd: 40_000, stockCount: 2, currency: 'VND' }),
        createOrder: async (_ctx, params) => ({ outcome: 'processing', supplierOrderId: params.purchaseKey }),
      },
      sup2: {
        quoteProduct: async () => ({ available: open, costVnd: 40_000, stockCount: open ? 5 : 0, currency: 'VND' }),
        createOrder: async (_ctx, params) => {
          bought.push(params.quantity);
          return delivers();
        },
      },
    });
    const orderId = await buy(ctx, 'order_three_units', { quantity: 3 });
    await ctx.env.DB.prepare(`UPDATE product_offers SET is_active = 0 WHERE id = 'offer_sup1'`).run();
    open = true;

    await fulfillOrder(ctx.env, orderId);
    await fulfillOrder(ctx.env, orderId);
    expect(bought).toEqual([1]);
  });

  it('can buy again from the same supplier after a rejection', async () => {
    const keys: string[] = [];
    let accept = false;
    const createOrderAt = async (_ctx: unknown, params: { purchaseKey: string }) => {
      keys.push(params.purchaseKey);
      return accept ? delivers() : rejects();
    };
    const ctx = await setup({ sup1: { createOrder: createOrderAt }, sup2: { createOrder: createOrderAt } });
    const orderId = await buy(ctx, 'order_rejected');
    accept = true;

    expect(await fulfillOrder(ctx.env, orderId)).toBe('delivered');
    expect((await purchases(ctx)).map((p) => p.status)).toEqual(['failed', 'failed', 'succeeded']);
    expect(new Set(keys).size).toBe(3);
  });

  it('buys once when two retries run at the same time', async () => {
    let calls = 0;
    let accept = false;
    const createOrderAt = async () => {
      if (!accept) return rejects();
      calls += 1;
      return delivers();
    };
    const ctx = await setup({ sup1: { createOrder: createOrderAt }, sup2: { createOrder: createOrderAt } });
    const orderId = await buy(ctx, 'order_two_retries');
    const ticketsBefore = await count(ctx, 'tickets');
    accept = true;

    const env = { ...ctx.env, DB: withLatency(ctx.env.DB) };
    await Promise.all([fulfillOrder(env, orderId), fulfillOrder(env, orderId)]);
    expect(calls).toBe(1);
    expect(await count(ctx, 'delivered_items')).toBe(1);
    expect(await count(ctx, 'tickets')).toBe(ticketsBefore);
  });

  it('hands an interrupted call to the admin and asks for confirmation before buying again', async () => {
    const ctx = await setup({ sup1: { createOrder: rejects }, sup2: { createOrder: delivers } });
    const orderId = await buy(ctx, 'order_interrupted', { nowMs: 0 });
    // Dựng lại tình huống Worker dừng ngay sau khi gửi yêu cầu tới sup2.
    await ctx.env.DB.prepare('DELETE FROM delivered_items').run();
    await ctx.env.DB.prepare(
      `UPDATE supplier_purchases SET status = 'pending_call', quantity_delivered = 0 WHERE supplier_id = 'sup2'`,
    ).run();

    await pollPendingSupplierPurchases(ctx.env, 14 * MINUTE);
    expect((await purchases(ctx))[1].status).toBe('pending_call');
    const report = await pollPendingSupplierPurchases(ctx.env, 16 * MINUTE);
    expect(report.escalated).toBe(1);
    expect(await count(ctx, 'tickets')).toBe(1);
    expect(ctx.alerts.some((alert) => alert.includes('GIAO DỊCH NCC CẦN XÁC MINH'))).toBe(true);

    const hub = new FakeHub();
    hub.addUser('adm', { role: 'admin' });
    globalThis.fetch = hub.fetch;
    const admin = new Browser(ctx);
    await admin.signIn(hub, 'adm');
    const path = `/api/admin/orders/${orderId}/retry-fulfillment`;
    expect((await admin.send(path, { method: 'POST' })).status).toBe(409);
    expect(await count(ctx, 'delivered_items')).toBe(0);

    const confirmed = await admin.sendJson('POST', path, { supplierChecked: true });
    expect(await confirmed.json()).toEqual({ ok: true, status: 'delivered', waitingUnits: 0 });
  });
});

describe('Polling pending purchases', () => {
  it('keeps delivering other orders when one lookup fails, and backs off the failing one', async () => {
    let placed = 0;
    const ctx = await setup({
      sup1: {
        createOrder: async () => {
          placed += 1;
          return { outcome: 'processing', supplierOrderId: `A${placed}` };
        },
        getOrderStatus: async (_ctx, supplierOrderId) => {
          if (supplierOrderId === 'A1') throw new Error('Supplier HTTP 503');
          return delivers();
        },
      },
      sup2: { createOrder: rejects },
    });
    await buy(ctx, 'order_broken', { nowMs: 0 });
    await buy(ctx, 'order_healthy', { nowMs: 1 });

    const first = await pollPendingSupplierPurchases(ctx.env, 2 * MINUTE);
    expect(first).toEqual({ polled: 2, completed: 1, escalated: 0 });
    const [broken, healthy] = await purchases(ctx);
    expect(healthy.status).toBe('succeeded');
    expect(broken).toMatchObject({ status: 'processing', retry_count: 1, last_error: 'Supplier HTTP 503' });

    const tooSoon = await pollPendingSupplierPurchases(ctx.env, 3 * MINUTE);
    expect(tooSoon.polled).toBe(0);
  });
});

describe('Supplier details stay out of reach', () => {
  /** Đặt một đơn qua API bằng adapter thật `aitools`, vốn gửi API key trong đường dẫn. */
  async function orderFromAitools(respond: (url: string) => Response) {
    const ctx = createTestContext();
    registerBuiltinAdapters();
    await ctx.seedUser({ id: 'u1', username: 'u1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 1_000_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'seed',
      idempotencyKey: 'seed',
    });
    await ctx.seedSupplier({ id: 'sup1', code: 'aitools', adapterKey: 'aitools' });
    await ctx.env.DB.prepare(`UPDATE suppliers SET api_key_encrypted = ?1 WHERE id = 'sup1'`)
      .bind(await encryptSecret(API_KEY, ctx.env.DELIVERY_KEY))
      .run();
    await ctx.seedOffer({
      id: 'offer1',
      productId: 'prod_capcut_pro',
      supplierId: 'sup1',
      externalProductId: 'p1',
      priority: 1,
      costVnd: 40_000,
    });

    const hub = new FakeHub();
    hub.addUser('u1');
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.startsWith('https://supplier.test') ? respond(url) : hub.fetch(input, init);
    }) as typeof fetch;
    const customer = new Browser(ctx);
    await customer.signIn(hub, 'u1');
    const response = await customer.sendJson('POST', '/api/orders', {
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'order_aitools',
    });
    expect(response.status).toBe(201);
    return { ctx, customer };
  }

  const catalog = () => Response.json({ products: [{ id: 'p1', name: 'x', price_vnd: 40_000, stock: 5 }] });

  it('shows the customer a neutral ticket while the admin keeps the diagnostics', async () => {
    const { ctx, customer } = await orderFromAitools((url) =>
      url.includes('/products') ? catalog() : Response.json({ balanceVnd: 1234 }),
    );
    const list = (await (await customer.send('/api/tickets')).json()) as { tickets: Array<{ id: string }> };
    expect(list.tickets).toHaveLength(1);
    const detail = await (await customer.send(`/api/tickets/${list.tickets[0].id}`)).text();
    for (const visible of [JSON.stringify(list), detail]) {
      expect(visible).not.toMatch(/aitools|1234|NCC|purchase_key/);
      expect(visible).toContain('Shop đang xử lý đơn hàng của bạn');
    }

    const stored = await ctx.env.DB.prepare('SELECT description FROM tickets').first<{ description: string }>();
    expect(stored?.description).toMatch(/aitools.*1234/);
  });

  it('never stores the supplier API key in tickets, offers or alerts', async () => {
    const { ctx } = await orderFromAitools(() => new Response('{}', { status: 500 }));
    const ticket = await ctx.env.DB.prepare('SELECT description FROM tickets').first<{ description: string }>();
    const offer = await ctx.env.DB.prepare('SELECT last_error FROM product_offers').first<{ last_error: string }>();
    expect(ticket?.description).toContain('Supplier HTTP 500');
    expect(offer?.last_error).toContain('Supplier HTTP 500');
    expect(JSON.stringify([ticket, offer, ctx.alerts])).not.toContain(API_KEY);
  });

  it('encrypts the raw supplier response that contains the delivered account', async () => {
    const { ctx } = await orderFromAitools((url) => {
      if (url.includes('/products')) return catalog();
      if (url.includes('/balance')) return Response.json({ balanceVnd: 900_000 });
      return Response.json({ order_code: 'X1', status: 'completed', accounts: ['buyer@mail.com|PLAINPASS'] });
    });
    const [purchase] = await purchases(ctx);
    expect(purchase.status).toBe('succeeded');
    expect(purchase.raw_summary).not.toContain('PLAINPASS');
    expect(await decryptSecret(purchase.raw_summary!, ctx.env.DELIVERY_KEY)).toContain('PLAINPASS');
  });
});
