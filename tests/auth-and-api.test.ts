import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Browser, send } from './helpers/client.ts';
import { FakeHub, HUB_URL } from './helpers/fakeHub.ts';
import { createTestContext, type TestContext } from './helpers/testEnv.ts';

const MINUTE_MS = 60_000;

let ctx: TestContext;
let hub: FakeHub;
let browser: Browser;

beforeEach(() => {
  ctx = createTestContext();
  hub = new FakeHub();
  browser = new Browser(ctx);
  vi.stubGlobal('fetch', hub.fetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Sign-in through the shared hub', () => {
  it('signs a hub user in and keeps customers out of admin routes', async () => {
    hub.addUser('u1', { preferred_username: 'khach01' });
    expect(await browser.signIn(hub, 'u1')).toBe('/');

    expect(await browser.me()).toMatchObject({ user: { id: 'u1', username: 'khach01', role: 'customer' }, walletBalanceVnd: 0 });
    expect((await browser.send('/api/admin/dashboard')).status).toBe(403);

    const session = await ctx.env.DB.prepare('SELECT token FROM session').first<{ token: string }>();
    expect([...browser.cookies.values()]).not.toContain(session!.token);
  });

  it('opens the hub registration page and comes back signed in', async () => {
    hub.addUser('u1');
    const started = await browser.send('/api/auth/register');
    expect(started.headers.get('Location')).toMatch(`${HUB_URL}/register?next=`);
    expect(await browser.signIn(hub, 'u1', 'register')).toBe('/');
    expect((await browser.me()).user?.id).toBe('u1');
  });

  it('takes the admin role from the hub', async () => {
    hub.addUser('boss', { role: 'admin' });
    await browser.signIn(hub, 'boss');
    expect((await browser.send('/api/admin/dashboard')).status).toBe(200);
  });

  it('refuses a callback that does not belong to this browser', async () => {
    hub.addUser('u1');
    const started = await new Browser(ctx).send('/api/auth/login');
    const callback = hub.signIn(started.headers.get('Location')!, 'u1');
    expect((await browser.send(callback.href)).headers.get('Location')).toBe('/auth?error=expired');

    await browser.send('/api/auth/login');
    expect((await browser.send(callback.href)).headers.get('Location')).toBe('/auth?error=expired');
    expect((await browser.me()).user).toBeNull();
  });

  it('explains why a banned user or a silent hub cannot sign in', async () => {
    hub.addUser('u1', { status: 'banned' });
    expect(await browser.signIn(hub, 'u1')).toBe('/auth?error=banned');

    hub.addUser('u2');
    const started = await browser.send('/api/auth/login');
    const callback = hub.signIn(started.headers.get('Location')!, 'u2');
    hub.down = true;
    expect((await browser.send(callback.href)).headers.get('Location')).toBe('/auth?error=unavailable');
    expect((await browser.me()).user).toBeNull();
  });

  it('drops old sessions after a password change or a ban, but not when the hub is down', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    hub.addUser('u1');
    await browser.signIn(hub, 'u1');

    hub.down = true;
    vi.setSystemTime(Date.now() + 6 * MINUTE_MS);
    await browser.me();
    expect((await browser.me()).user?.id).toBe('u1');

    hub.down = false;
    hub.addUser('u1', { auth_version: 2 });
    vi.setSystemTime(Date.now() + MINUTE_MS);
    await browser.me();
    expect((await browser.me()).user?.id).toBe('u1');
    vi.setSystemTime(Date.now() + 5 * MINUTE_MS);
    await browser.me();
    expect((await browser.me()).user).toBeNull();

    await browser.signIn(hub, 'u1');
    hub.addUser('u1', { auth_version: 3, status: 'banned' });
    vi.setSystemTime(Date.now() + 6 * MINUTE_MS);
    await browser.me();
    expect((await browser.me()).user).toBeNull();
  });

  it('signs out here and at the hub', async () => {
    hub.addUser('u1');
    await browser.signIn(hub, 'u1');
    const stolen = new Browser(ctx);
    for (const [name, value] of browser.cookies) stolen.cookies.set(name, value);

    const response = await browser.send('/api/auth/sign-out', { method: 'POST' });
    expect(await response.json()).toEqual({ next: `${HUB_URL}/logout?client_id=shop` });
    expect((await browser.me()).user).toBeNull();
    expect((await stolen.me()).user).toBeNull();
  });

  it('leads to the hub pages and nowhere else', async () => {
    expect((await browser.send('/api/hub/account')).headers.get('Location')).toBe(`${HUB_URL}/account`);
    expect((await browser.send('/api/hub/bank')).headers.get('Location')).toBe(`${HUB_URL}/admin/bank`);
    expect((await browser.send('/api/hub/toString')).status).toBe(404);
  });
});

describe('Customer and admin API', () => {
  it('keeps public catalog free of supplier costs and enforces auth on orders', async () => {
    const catalogRes = await send(ctx, '/api/catalog/products');
    expect(catalogRes.status).toBe(200);
    const raw = await catalogRes.text();
    expect(raw).not.toContain('costVnd');
    expect(raw).not.toContain('cost_vnd');

    expect((await send(ctx, '/api/orders')).status).toBe(401);
  });

  it('supports profile updates, admin price approval, and admin manual delivery', async () => {
    hub.addUser('boss', { role: 'admin' });
    await browser.signIn(hub, 'boss');

    const profileRes = await browser.sendJson('PATCH', '/api/account/profile', {
      name: 'Admin Updated',
      telegramChatId: '12345678',
    });
    expect(profileRes.status).toBe(200);
    // Đăng nhập lại không ghi đè tên hiển thị đã đặt ở web này.
    await browser.signIn(hub, 'boss');
    expect((await browser.me()).user).toMatchObject({ name: 'Admin Updated', telegramChatId: '12345678' });

    await ctx.env.DB.prepare(
      `UPDATE products SET sale_status = 'paused_price_anomaly', pending_cost_vnd = 120000 WHERE id = 'prod_capcut_pro'`,
    ).run();
    const approveRes = await browser.sendJson('POST', '/api/admin/products/prod_capcut_pro/approve-price', {
      priceVnd: 150_000,
    });
    expect(approveRes.status).toBe(200);
    const prodAfter = await ctx.env.DB.prepare('SELECT sale_status, cost_vnd, price_vnd FROM products WHERE id = ?1')
      .bind('prod_capcut_pro')
      .first();
    expect(prodAfter).toEqual({ sale_status: 'active', cost_vnd: 120_000, price_vnd: 150_000 });

    await ctx.env.DB.prepare(
      'INSERT OR REPLACE INTO wallets (user_id, balance_vnd, created_at, updated_at) VALUES (?1, 300000, ?2, ?2)',
    )
      .bind('boss', Date.now())
      .run();
    const orderRes = await browser.sendJson('POST', '/api/orders', {
      items: [{ productId: 'prod_canva_pro_upgrade', quantity: 1, customerInputValue: 'owner@canva.test' }],
      paymentMethod: 'wallet',
      idempotencyKey: 'manual_deliv_order_1',
    });
    expect(orderRes.status).toBe(201);
    const { order } = (await orderRes.json()) as { order: { id: string; items: Array<{ id: string }> } };

    const deliverRes = await browser.sendJson('POST', `/api/admin/orders/${order.id}/manual-deliver`, {
      orderItemId: order.items[0].id,
      payloads: ['Upgraded owner@canva.test successfully'],
    });
    expect(deliverRes.status).toBe(200);
    const ordAfter = await ctx.env.DB.prepare('SELECT status FROM orders WHERE id = ?1')
      .bind(order.id)
      .first<{ status: string }>();
    expect(ordAfter?.status).toBe('delivered');
  });
});
