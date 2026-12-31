import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleScheduledCron } from '../workers/cron.ts';
import { encryptSecret } from '../workers/lib/crypto.ts';
import type { PaymentEvent } from '../workers/routes/hub.ts';
import { ensurePaidOrderFulfilledAndCheckReadiness } from '../workers/services/orders.ts';
import { getWalletBalance, reconcileWallets } from '../workers/services/wallet.ts';
import { Browser, send } from './helpers/client.ts';
import { FakeHub, signEvent } from './helpers/fakeHub.ts';
import { withLatency } from './helpers/mockD1.ts';
import { createTestContext, type TestContext } from './helpers/testEnv.ts';

const PRODUCT = 'prod_chatgpt_plus';
const EVERY_MINUTE = '* * * * *';

interface Bought {
  id: string;
  orderCode: string;
  totalVnd: number;
  paymentIntent: { id: string; payableVnd: number };
}

let ctx: TestContext;
let hub: FakeHub;
let browser: Browser;
let nextTransaction = 1;

beforeEach(async () => {
  ctx = createTestContext();
  hub = new FakeHub();
  browser = new Browser(ctx);
  vi.stubGlobal('fetch', hub.fetch);
  hub.addUser('u1');
  await browser.signIn(hub, 'u1');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const order = (idempotencyKey: string) =>
  browser.sendJson('POST', '/api/orders', {
    items: [{ productId: PRODUCT, quantity: 1 }],
    paymentMethod: 'bank_qr',
    idempotencyKey,
  });

async function buy(idempotencyKey = `order_key_${nextTransaction}`): Promise<Bought> {
  const response = await order(idempotencyKey);
  expect(response.status).toBe(201);
  return ((await response.json()) as { order: Bought }).order;
}

const eventFor = (intent: { id: string; payableVnd: number } | null, patch: Partial<PaymentEvent> = {}): PaymentEvent => ({
  transactionId: String(187523456789010000n + BigInt(nextTransaction++)),
  type: 'paid',
  ref: intent?.id ?? null,
  userId: 'u1',
  amount: intent?.payableVnd ?? 0,
  paidAt: Date.now(),
  ...patch,
});

const notify = (event: PaymentEvent) => send(ctx, '/api/hub/events', signEvent(event));

async function pay(...args: Parameters<typeof eventFor>): Promise<void> {
  expect((await notify(eventFor(...args))).status).toBe(200);
}

const readOrder = (id: string) =>
  ctx.env.DB.prepare('SELECT status, payment_status, fulfillment_due FROM orders WHERE id = ?1').bind(id).first();
const readIntent = (id: string) =>
  ctx.env.DB.prepare('SELECT status FROM payment_intents WHERE id = ?1').bind(id).first<string>('status');
const countRows = (table: 'bank_inbox' | 'orders' | 'delivered_items') =>
  ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>('n');
const runCron = () => handleScheduledCron(ctx.env, EVERY_MINUTE, Date.now());

async function addStock(id: string): Promise<void> {
  await ctx.env.DB.prepare(
    `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
     VALUES (?1, ?2, ?3, 280000, 'available', ?4)`,
  )
    .bind(id, PRODUCT, await encryptSecret('acc@mail.test|pass', ctx.env.DELIVERY_KEY), Date.now())
    .run();
}

describe('Bank transfers through the shared hub', () => {
  it('asks the hub for the amount, then delivers once after the hub reports the money', async () => {
    await addStock('stk1');
    await addStock('stk2');
    const bought = await buy();
    // Admin nhận ra đơn ở trang giao dịch của trung tâm bằng mã này.
    const reserved = hub.payments.get(bought.orderCode)!;
    expect(reserved).toMatchObject({ userId: 'u1', price: bought.totalVnd });

    const view = await browser.send(`/api/payments/intents/${bought.paymentIntent.id}`);
    const viewBody = (await view.json()) as { paymentIntent: { qrUrl: string } };
    expect(viewBody).toMatchObject({
      paymentIntent: {
        status: 'pending',
        payableVnd: reserved.amount,
        discountVnd: bought.totalVnd - reserved.amount,
        accountNumber: '0123452867',
        qrUrl: `https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=${reserved.amount}`,
      },
    });
    expect(viewBody.paymentIntent.qrUrl).not.toContain('addInfo');
    expect(viewBody.paymentIntent.qrUrl).not.toContain('accountName');
    expect(viewBody.paymentIntent.qrUrl).not.toContain('compact2');
    // Mở trang chờ cũng nhắc trung tâm xem hộp thư.
    expect(hub.calls).toContain(`GET /api/payments/${bought.paymentIntent.id}`);

    const event = eventFor(bought.paymentIntent);
    await Promise.all([notify(event), notify(event)]);
    await notify(event);
    expect(await readOrder(bought.id)).toEqual({ status: 'delivered', payment_status: 'paid', fulfillment_due: 0 });
    expect(await readIntent(bought.paymentIntent.id)).toBe('matched');
    expect(await countRows('delivered_items')).toBe(1);
    expect(await countRows('bank_inbox')).toBe(1);
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(0);

    const matchedView = await browser.send(`/api/payments/intents/${bought.paymentIntent.id}`);
    expect(await matchedView.json()).toMatchObject({
      paymentIntent: {
        status: 'matched',
        orderStatus: 'delivered',
        fulfillmentReady: true,
      },
    });
    const orderDetail = await browser.send(`/api/orders/${bought.id}`);
    expect(await orderDetail.json()).toMatchObject({
      order: {
        status: 'delivered',
        items: [{ deliveredUnits: [{ payload: 'acc@mail.test|pass' }] }],
      },
    });

    await Promise.all([runCron(), runCron()]);
    expect(await readOrder(bought.id)).toEqual({ status: 'delivered', payment_status: 'paid', fulfillment_due: 0 });
    expect(await countRows('delivered_items')).toBe(1);
  });

  it('credits the full top-up amount once', async () => {
    const response = await browser.sendJson('POST', '/api/wallet/topup', { amountVnd: 100_000 });
    expect(response.status).toBeLessThan(300);
    const { paymentIntent: intent } = (await response.json()) as {
      paymentIntent: { id: string; payableVnd: number; qrUrl: string };
    };
    expect(intent.payableVnd).toBeLessThan(100_000);
    expect(intent.qrUrl).toBe(
      `https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=${intent.payableVnd}`,
    );
    expect(intent.qrUrl).not.toContain('addInfo');
    const event = eventFor(intent);
    await Promise.all([notify(event), notify(event)]);
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(100_000);
    expect(await reconcileWallets(ctx.env.DB)).toMatchObject({ ok: true });
  });

  it('normalizes legacy compact2 qr_url rows on read endpoints without addInfo', async () => {
    const bought = await buy('legacy_qr_order');
    const legacyUrl = `https://img.vietqr.io/image/970428-0123452867-compact2.png?amount=${bought.paymentIntent.payableVnd}&addInfo=${bought.paymentIntent.id}&accountName=LEGACY+NAME`;
    await ctx.env.DB.prepare('UPDATE payment_intents SET qr_url = ?1 WHERE id = ?2')
      .bind(legacyUrl, bought.paymentIntent.id)
      .run();

    const expectedQrUrl = `https://img.vietqr.io/image/970428-0123452867-qr_only.svg?amount=${bought.paymentIntent.payableVnd}`;

    const intentBody = (await (await browser.send(`/api/payments/intents/${bought.paymentIntent.id}`)).json()) as {
      paymentIntent: { qrUrl: string };
    };
    expect(intentBody.paymentIntent.qrUrl).toBe(expectedQrUrl);
    expect(intentBody.paymentIntent.qrUrl).not.toContain('addInfo');

    const orderBody = (await (await browser.send(`/api/orders/${bought.id}`)).json()) as {
      order: { paymentIntent: { qrUrl: string } };
    };
    expect(orderBody.order.paymentIntent.qrUrl).toBe(expectedQrUrl);
    expect(orderBody.order.paymentIntent.qrUrl).not.toContain('addInfo');
  });

  it('proxies VietQR SVG and PNG for owner and admin with strict headers', async () => {
    const svgBody = '<svg xmlns="http://www.w3.org/2000/svg" width="490" height="490"></svg>';
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    let upstreamMode: 'svg' | 'png' = 'svg';
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://img.vietqr.io/')) {
        if (upstreamMode === 'svg') {
          return new Response(svgBody, {
            status: 200,
            headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' },
          });
        }
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return hub.fetch(input, init);
    });

    const bought = await buy('qr_proxy_owner');
    const ownerRes = await browser.send(`/api/payments/intents/${bought.paymentIntent.id}/qr`);
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');
    expect(ownerRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ownerRes.headers.get('content-security-policy')).toContain("script-src 'none'");
    expect(await ownerRes.text()).toBe(svgBody);

    hub.addUser('boss', { role: 'admin' });
    const admin = new Browser(ctx);
    await admin.signIn(hub, 'boss');
    upstreamMode = 'png';
    const adminRes = await admin.send(`/api/payments/intents/${bought.paymentIntent.id}/qr`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get('content-type')).toBe('image/png');
    expect(adminRes.headers.get('content-security-policy')).toBeNull();
    expect(new Uint8Array(await adminRes.arrayBuffer())).toEqual(pngBytes);
  });

  it('enforces auth and ownership on VietQR proxy endpoint', async () => {
    const bought = await buy('qr_proxy_auth');

    const unauth = await send(ctx, `/api/payments/intents/${bought.paymentIntent.id}/qr`);
    expect(unauth.status).toBe(401);

    const missing = await browser.send('/api/payments/intents/TD-DOESNOTEXIST/qr');
    expect(missing.status).toBe(404);

    hub.addUser('u2');
    const other = new Browser(ctx);
    await other.signIn(hub, 'u2');
    const forbidden = await other.send(`/api/payments/intents/${bought.paymentIntent.id}/qr`);
    expect(forbidden.status).toBe(403);
  });

  it('returns 502 from VietQR proxy when upstream fails or returns invalid content type', async () => {
    let mode: 'http500' | 'throw' | 'html' = 'http500';
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://img.vietqr.io/')) {
        if (mode === 'http500') return new Response('err', { status: 500 });
        if (mode === 'throw') throw new TypeError('network down');
        return new Response('<html>bad</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      return hub.fetch(input, init);
    });

    const bought = await buy('qr_proxy_502');
    expect((await browser.send(`/api/payments/intents/${bought.paymentIntent.id}/qr`)).status).toBe(502);

    mode = 'throw';
    expect((await browser.send(`/api/payments/intents/${bought.paymentIntent.id}/qr`)).status).toBe(502);

    mode = 'html';
    expect((await browser.send(`/api/payments/intents/${bought.paymentIntent.id}/qr`)).status).toBe(502);
  });

  it('puts a second transfer for the same order into the wallet, even when both arrive together', async () => {
    const bought = await buy();
    const { payableVnd } = bought.paymentIntent;
    await Promise.all([notify(eventFor(bought.paymentIntent)), notify(eventFor(bought.paymentIntent))]);
    expect(await readOrder(bought.id)).toMatchObject({ payment_status: 'paid' });
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(payableVnd);
    expect(await countRows('bank_inbox')).toBe(2);
  });

  it('auto-cancels an expired order and credits late assigned money to the wallet', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await addStock('stk_late');
    const bought = await buy();
    vi.setSystemTime(Date.now() + 20 * 60_000);
    const view = await browser.send(`/api/payments/intents/${bought.paymentIntent.id}`);
    expect(await view.json()).toMatchObject({ paymentIntent: { status: 'expired' } });
    expect(await readOrder(bought.id)).toEqual({
      status: 'cancelled',
      payment_status: 'unpaid',
      fulfillment_due: 0,
    });
    await runCron();
    expect(await readIntent(bought.paymentIntent.id)).toBe('expired');
    expect(await readOrder(bought.id)).toEqual({
      status: 'cancelled',
      payment_status: 'unpaid',
      fulfillment_due: 0,
    });

    const lateAmount = bought.paymentIntent.payableVnd + 5_000;
    await pay(bought.paymentIntent, { type: 'assigned', amount: lateAmount });
    expect(await readOrder(bought.id)).toEqual({
      status: 'cancelled',
      payment_status: 'unpaid',
      fulfillment_due: 0,
    });
    expect(await countRows('delivered_items')).toBe(0);
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(lateAmount);
    expect(await reconcileWallets(ctx.env.DB)).toMatchObject({ ok: true });
  });

  it('delivers an active order when overpaid and credits the extra amount to the wallet', async () => {
    await addStock('stk_overpay');
    const bought = await buy('overpay_active');
    await pay(bought.paymentIntent, { amount: bought.paymentIntent.payableVnd + 5_000 });
    expect(await readOrder(bought.id)).toEqual({
      status: 'delivered',
      payment_status: 'paid',
      fulfillment_due: 0,
    });
    expect(await countRows('delivered_items')).toBe(1);
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(5_000);
  });

  it('cron auto-cancels both newly overdue and legacy stuck orders while leaving active and paid orders untouched', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await addStock('stk_cron_paid');

    const overdue = await buy('cron_overdue_1');
    const legacy = await buy('cron_legacy_1');
    const paid = await buy('cron_paid_1');
    await pay(paid.paymentIntent);

    await ctx.env.DB.prepare(`UPDATE payment_intents SET status = 'expired' WHERE id = ?1`)
      .bind(legacy.paymentIntent.id)
      .run();

    vi.setSystemTime(Date.now() + 20 * 60_000);
    const fresh = await buy('cron_fresh_1');

    await runCron();

    expect(await readIntent(overdue.paymentIntent.id)).toBe('expired');
    expect(await readOrder(overdue.id)).toMatchObject({ status: 'cancelled', payment_status: 'unpaid' });
    expect(await readIntent(legacy.paymentIntent.id)).toBe('expired');
    expect(await readOrder(legacy.id)).toMatchObject({ status: 'cancelled', payment_status: 'unpaid' });
    expect(await readIntent(fresh.paymentIntent.id)).toBe('pending');
    expect(await readOrder(fresh.id)).toMatchObject({ status: 'pending_payment', payment_status: 'unpaid' });
    expect(await readOrder(paid.id)).toMatchObject({ status: 'delivered', payment_status: 'paid' });
  });

  it('lazily cancels overdue unpaid orders on read endpoints without running cron', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    hub.addUser('boss', { role: 'admin' });
    const admin = new Browser(ctx);
    await admin.signIn(hub, 'boss');

    const viaList = await buy('lazy_list');
    const viaDetail = await buy('lazy_detail');
    const viaIntent = await buy('lazy_intent');
    const viaAdmin = await buy('lazy_admin');

    vi.setSystemTime(Date.now() + 20 * 60_000);

    const detailBody = (await (await browser.send(`/api/orders/${viaDetail.id}`)).json()) as {
      order: { status: string; paymentIntent: { status: string } };
    };
    expect(detailBody.order.status).toBe('cancelled');
    expect(detailBody.order.paymentIntent.status).toBe('expired');
    expect(await readOrder(viaDetail.id)).toMatchObject({ status: 'cancelled' });

    const intentBody = (await (await browser.send(`/api/payments/intents/${viaIntent.paymentIntent.id}`)).json()) as {
      paymentIntent: { status: string };
    };
    expect(intentBody.paymentIntent.status).toBe('expired');
    expect(await readOrder(viaIntent.id)).toMatchObject({ status: 'cancelled' });

    const listBody = (await (await browser.send('/api/orders')).json()) as {
      orders: Array<{ id: string; status: string }>;
    };
    expect(listBody.orders.find((o) => o.id === viaList.id)?.status).toBe('cancelled');
    expect(await readOrder(viaList.id)).toMatchObject({ status: 'cancelled' });

    const adminListBody = (await (await admin.send('/api/admin/orders')).json()) as {
      orders: Array<{ id: string; status: string }>;
    };
    expect(adminListBody.orders.find((o) => o.id === viaAdmin.id)?.status).toBe('cancelled');
    expect(await readOrder(viaAdmin.id)).toMatchObject({ status: 'cancelled' });
  });

  it('expires overdue wallet_topup intents and still credits full originalVnd on late assignment', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const response = await browser.sendJson('POST', '/api/wallet/topup', { amountVnd: 100_000 });
    expect(response.status).toBe(201);
    const { paymentIntent: intent } = (await response.json()) as {
      paymentIntent: { id: string; payableVnd: number };
    };

    vi.setSystemTime(Date.now() + 20 * 60_000);
    await runCron();
    expect(await readIntent(intent.id)).toBe('expired');

    await pay(intent, { type: 'assigned' });
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(100_000);
    expect(await reconcileWallets(ctx.env.DB)).toMatchObject({ ok: true });
  });

  it('puts money that pays no order into the wallet', async () => {
    const short = await buy('short_order');
    await pay(short.paymentIntent, { type: 'assigned', amount: 5_000 });
    expect(await readOrder(short.id)).toMatchObject({ payment_status: 'unpaid' });
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(5_000);

    const cancelled = await buy('cancelled_order');
    await ctx.env.DB.prepare(`UPDATE orders SET status = 'cancelled' WHERE id = ?1`).bind(cancelled.id).run();
    await pay(cancelled.paymentIntent, { type: 'assigned' });
    expect(await readOrder(cancelled.id)).toMatchObject({ status: 'cancelled', payment_status: 'unpaid' });
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(5_000 + cancelled.paymentIntent.payableVnd);
  });

  it('accepts assigned money for a hub user who never opened this shop, and lists it for the admin', async () => {
    hub.addUser('u9', { preferred_username: 'khachmoi' });
    await pay(null, { type: 'assigned', userId: 'u9', amount: 50_000 });
    expect(await getWalletBalance(ctx.env.DB, 'u9')).toBe(50_000);

    hub.addUser('boss', { role: 'admin' });
    const admin = new Browser(ctx);
    await admin.signIn(hub, 'boss');
    const { events } = (await (await admin.send('/api/admin/payments/inbox')).json()) as { events: unknown[] };
    expect(events).toEqual([
      expect.objectContaining({ amountVnd: 50_000, username: 'khachmoi', assignedByAdmin: true, orderId: null }),
    ]);
  });

  it('never pays the order of another user', async () => {
    const bought = await buy();
    hub.addUser('u2');
    await pay(bought.paymentIntent, { userId: 'u2' });
    expect(await readOrder(bought.id)).toMatchObject({ payment_status: 'unpaid' });
    expect(await getWalletBalance(ctx.env.DB, 'u2')).toBe(bought.paymentIntent.payableVnd);
  });

  it('rejects events that the hub did not just sign', async () => {
    const event = eventFor(null, { amount: 50_000 });
    const tooOld = Math.floor(Date.now() / 1000) - 6 * 60;
    expect((await send(ctx, '/api/hub/events', signEvent(event, 'wrong-secret'))).status).toBe(401);
    expect((await send(ctx, '/api/hub/events', signEvent(event, undefined, tooOld))).status).toBe(401);
    expect((await send(ctx, '/api/hub/events', { method: 'POST', body: JSON.stringify(event) })).status).toBe(401);
    const tampered = signEvent(event);
    tampered.body = JSON.stringify({ ...event, amount: 5_000_000 });
    expect((await send(ctx, '/api/hub/events', tampered)).status).toBe(401);
    expect(await countRows('bank_inbox')).toBe(0);
  });

  it('creates no order when the hub cannot reserve an amount', async () => {
    hub.refusal = { status: 409, error: 'too_many_waiting' };
    const tooMany = await order('refused_order_1');
    expect(tooMany.status).toBe(409);
    expect(await tooMany.json()).toEqual({ error: expect.stringContaining('quá nhiều phiếu chờ') });

    hub.refusal = { status: 503, error: 'bank_not_ready' };
    expect((await order('refused_order_1')).status).toBe(503);
    expect((await browser.sendJson('POST', '/api/wallet/topup', { amountVnd: 100_000 })).status).toBe(503);
    hub.down = true;
    expect((await order('refused_order_1')).status).toBe(503);
    expect(await countRows('orders')).toBe(0);
  });

  it('returns the same order and payment when the customer sends the same checkout again', async () => {
    const first = await buy('lost_response_key');
    const again = await order('lost_response_key');
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({
      replayed: true,
      order: { id: first.id, paymentIntent: { id: first.paymentIntent.id } },
    });
    expect(await countRows('orders')).toBe(1);
  });

  it('gives the amount back when a double click creates only one order', async () => {
    const responses = await Promise.all([order('double_click_1'), order('double_click_1')]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await countRows('orders')).toBe(1);
    expect([...hub.payments.values()].map((p) => p.status).sort()).toEqual(['cancelled', 'pending']);
  });

  it('warns the admin when a paid order cannot be delivered, and does not buy again', async () => {
    const bought = await buy();
    await ctx.env.DB.prepare('ALTER TABLE stock_items RENAME TO stock_items_gone').run();
    await pay(bought.paymentIntent);
    expect(await readOrder(bought.id)).toMatchObject({ payment_status: 'paid', fulfillment_due: 0 });
    expect(ctx.alerts.filter((a) => a.includes('Đã nhận tiền nhưng giao hàng lỗi'))).toHaveLength(1);
    await runCron();
    expect(ctx.alerts).toHaveLength(1);
  });

  it('delivers once through fallback endpoints and cron when fulfillment_due stays 1', async () => {
    await addStock('stk_fallback_1');
    await addStock('stk_fallback_2');
    const bought = await buy('fallback_due_order');
    const now = Date.now();
    await ctx.env.DB.prepare(
      `UPDATE payment_intents SET status = 'matched', updated_at = ?1 WHERE id = ?2`,
    )
      .bind(now, bought.paymentIntent.id)
      .run();
    await ctx.env.DB.prepare(
      `UPDATE orders SET payment_status = 'paid', status = 'preparing', paid_at = ?1, fulfillment_due = 1, updated_at = ?1 WHERE id = ?2`,
    )
      .bind(now, bought.id)
      .run();

    const latentCtx: TestContext = { ...ctx, env: { ...ctx.env, DB: withLatency(ctx.env.DB) } };
    const latentBrowser = new Browser(latentCtx);
    for (const [name, value] of browser.cookies) {
      latentBrowser.cookies.set(name, value);
    }

    const [intentRes, orderRes] = await Promise.all([
      latentBrowser.send(`/api/payments/intents/${bought.paymentIntent.id}`),
      latentBrowser.send(`/api/orders/${bought.id}`),
      handleScheduledCron(latentCtx.env, EVERY_MINUTE, now),
    ]);
    expect(intentRes.status).toBe(200);
    expect(orderRes.status).toBe(200);
    expect(await readOrder(bought.id)).toEqual({
      status: 'delivered',
      payment_status: 'paid',
      fulfillment_due: 0,
    });
    expect(await countRows('delivered_items')).toBe(1);
  });

  it('reports fulfillmentReady accurately while a paid order is still preparing', async () => {
    const now = Date.now();
    const bought = await buy('readiness_order');
    await ctx.env.DB.prepare(
      `UPDATE orders SET payment_status = 'paid', status = 'preparing', paid_at = ?1, fulfillment_due = 0, updated_at = ?1 WHERE id = ?2`,
    )
      .bind(now, bought.id)
      .run();

    expect(await ensurePaidOrderFulfilledAndCheckReadiness(ctx.env, bought.id, now + 1_000)).toEqual({
      orderStatus: 'preparing',
      fulfillmentReady: false,
    });
    expect(await ensurePaidOrderFulfilledAndCheckReadiness(ctx.env, bought.id, now + 16_000)).toEqual({
      orderStatus: 'preparing',
      fulfillmentReady: true,
    });

    await ctx.seedSupplier({ id: 'sup_ready', code: 'sup_ready', adapterKey: 'mock_ready' });
    await ctx.seedOffer({
      id: 'offer_ready',
      productId: PRODUCT,
      supplierId: 'sup_ready',
      externalProductId: 'ext_1',
      priority: 1,
      costVnd: 100_000,
    });
    const itemId = await ctx.env.DB.prepare('SELECT id FROM order_items WHERE order_id = ?1')
      .bind(bought.id)
      .first<string>('id');
    await ctx.env.DB.prepare(
      `INSERT INTO supplier_purchases (
        id, order_id, order_item_id, offer_id, supplier_id, purchase_key,
        external_product_id, quantity_requested, quantity_delivered, unit_cost_vnd,
        total_cost_vnd, status, retry_count, created_at, updated_at
      ) VALUES ('pur_ready', ?1, ?2, 'offer_ready', 'sup_ready', 'pk_ready', 'ext_1', 1, 0, 100000, 0, 'pending_call', 0, ?3, ?3)`,
    )
      .bind(bought.id, itemId, now)
      .run();
    expect(await ensurePaidOrderFulfilledAndCheckReadiness(ctx.env, bought.id, now + 2_000)).toEqual({
      orderStatus: 'preparing',
      fulfillmentReady: false,
    });

    await ctx.env.DB.prepare(`UPDATE supplier_purchases SET status = 'processing' WHERE id = 'pur_ready'`).run();
    expect(await ensurePaidOrderFulfilledAndCheckReadiness(ctx.env, bought.id, now + 2_000)).toEqual({
      orderStatus: 'preparing',
      fulfillmentReady: true,
    });

    await ctx.env.DB.prepare(`UPDATE supplier_purchases SET status = 'pending_call' WHERE id = 'pur_ready'`).run();
    await ctx.env.DB.prepare(
      `INSERT INTO tickets (
        id, ticket_code, user_id, category, status, priority, subject, description, order_id, created_at, updated_at
      ) VALUES ('tkt_ready', 'TKT-READY1', 'u1', 'fulfillment_issue', 'open', 'high', 'Sub', 'Desc', ?1, ?2, ?2)`,
    )
      .bind(bought.id, now)
      .run();
    expect(await ensurePaidOrderFulfilledAndCheckReadiness(ctx.env, bought.id, now + 2_000)).toEqual({
      orderStatus: 'preparing',
      fulfillmentReady: true,
    });

    await ctx.env.DB.prepare(`DELETE FROM tickets WHERE id = 'tkt_ready'`).run();
    await ctx.env.DB.prepare(`DELETE FROM supplier_purchases WHERE id = 'pur_ready'`).run();
    await ctx.env.DB.prepare(`UPDATE order_items SET fulfillment_mode = 'manual' WHERE order_id = ?1`)
      .bind(bought.id)
      .run();
    expect(await ensurePaidOrderFulfilledAndCheckReadiness(ctx.env, bought.id, now + 2_000)).toEqual({
      orderStatus: 'preparing',
      fulfillmentReady: true,
    });

    await ctx.env.DB.prepare(`UPDATE orders SET status = 'delivered' WHERE id = ?1`).bind(bought.id).run();
    expect(await ensurePaidOrderFulfilledAndCheckReadiness(ctx.env, bought.id, now + 2_000)).toEqual({
      orderStatus: 'delivered',
      fulfillmentReady: true,
    });
  });

  it('runs the daily jobs only in the 02:00 UTC run', async () => {
    const expired = () => ctx.env.DB.prepare('SELECT COUNT(*) AS n FROM session WHERE expiresAt < 10').first<number>('n');
    await ctx.env.DB.prepare(
      `INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt) VALUES ('old', 'old', 'u1', 1, 1, 1)`,
    ).run();
    await handleScheduledCron(ctx.env, '*/15 * * * *', Date.UTC(2027, 0, 5, 2, 15));
    expect(await expired()).toBe(1);
    await handleScheduledCron(ctx.env, '*/15 * * * *', Date.UTC(2027, 0, 5, 2, 0));
    expect(await expired()).toBe(0);
  });
});
