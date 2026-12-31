import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleScheduledCron } from '../workers/cron.ts';
import { encryptSecret } from '../workers/lib/crypto.ts';
import type { PaymentEvent } from '../workers/routes/hub.ts';
import { getWalletBalance, reconcileWallets } from '../workers/services/wallet.ts';
import { Browser, send } from './helpers/client.ts';
import { FakeHub, signEvent } from './helpers/fakeHub.ts';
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
        qrUrl: `https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=${reserved.amount}`,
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
    expect(await readOrder(bought.id)).toEqual({ status: 'preparing', payment_status: 'paid', fulfillment_due: 1 });
    expect(await readIntent(bought.paymentIntent.id)).toBe('matched');

    await Promise.all([runCron(), runCron()]);
    expect(await readOrder(bought.id)).toEqual({ status: 'delivered', payment_status: 'paid', fulfillment_due: 0 });
    expect(await countRows('delivered_items')).toBe(1);
    expect(await countRows('bank_inbox')).toBe(1);
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(0);
  });

  it('credits the full top-up amount once', async () => {
    const response = await browser.sendJson('POST', '/api/wallet/topup', { amountVnd: 100_000 });
    expect(response.status).toBeLessThan(300);
    const { paymentIntent: intent } = (await response.json()) as {
      paymentIntent: { id: string; payableVnd: number; qrUrl: string };
    };
    expect(intent.payableVnd).toBeLessThan(100_000);
    expect(intent.qrUrl).toBe(
      `https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=${intent.payableVnd}`,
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

    const expectedQrUrl = `https://img.vietqr.io/image/970428-0123452867-qr_only.png?amount=${bought.paymentIntent.payableVnd}`;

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

  it('puts a second transfer for the same order into the wallet, even when both arrive together', async () => {
    const bought = await buy();
    const { payableVnd } = bought.paymentIntent;
    await Promise.all([notify(eventFor(bought.paymentIntent)), notify(eventFor(bought.paymentIntent))]);
    expect(await readOrder(bought.id)).toMatchObject({ payment_status: 'paid' });
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(payableVnd);
    expect(await countRows('bank_inbox')).toBe(2);
  });

  it('settles an expired order when an admin assigns late money, with the extra in the wallet', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const bought = await buy();
    vi.setSystemTime(Date.now() + 20 * 60_000);
    const view = await browser.send(`/api/payments/intents/${bought.paymentIntent.id}`);
    expect(await view.json()).toMatchObject({ paymentIntent: { status: 'expired' } });
    await runCron();
    expect(await readIntent(bought.paymentIntent.id)).toBe('expired');

    await pay(bought.paymentIntent, { type: 'assigned', amount: bought.paymentIntent.payableVnd + 5_000 });
    expect(await readOrder(bought.id)).toMatchObject({ payment_status: 'paid', fulfillment_due: 1 });
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(5_000);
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
    await pay(bought.paymentIntent);
    await ctx.env.DB.prepare('ALTER TABLE stock_items RENAME TO stock_items_gone').run();
    await runCron();
    expect(ctx.alerts.filter((a) => a.includes('Đã nhận tiền nhưng giao hàng lỗi'))).toHaveLength(1);
    await runCron();
    expect(ctx.alerts).toHaveLength(1);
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
