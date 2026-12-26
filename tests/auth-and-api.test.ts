import { describe, expect, it } from 'vitest';
import { app } from '../workers/index.ts';
import { createTestContext } from './helpers/testEnv.ts';

describe('Auth, Better Auth D1 Adapter & Admin Access Control', () => {
  it('supports sign-up with username, sign-in with username, and blocks customer from admin routes', async () => {
    const ctx = createTestContext();
    const signupRes = await app.fetch(
      new Request('http://localhost:8787/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
        body: JSON.stringify({
          name: 'Test Customer',
          email: 'customer@example.com',
          username: 'customer01',
          password: 'Password123!',
        }),
      }),
      ctx.env,
    );
    expect(signupRes.status).toBe(200);

    const loginRes = await app.fetch(
      new Request('http://localhost:8787/api/auth/sign-in/username', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
        body: JSON.stringify({
          username: 'customer01',
          password: 'Password123!',
        }),
      }),
      ctx.env,
    );
    expect(loginRes.status).toBe(200);
    const rawCookies = (loginRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.()
      ?? (loginRes.headers.get('set-cookie') ? [loginRes.headers.get('set-cookie')!] : []);
    const cookieHeader = rawCookies.map((c) => c.split(';')[0]).join('; ');
    expect(cookieHeader.length).toBeGreaterThan(0);

    const meRes = await app.fetch(
      new Request('http://localhost:8787/api/me', {
        headers: { Cookie: cookieHeader },
      }),
      ctx.env,
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as { user: { username: string; role: string } };
    expect(meJson.user.username).toBe('customer01');
    expect(meJson.user.role).toBe('customer');

    const forbiddenAdmin = await app.fetch(
      new Request('http://localhost:8787/api/admin/dashboard', {
        headers: { Cookie: cookieHeader },
      }),
      ctx.env,
    );
    expect(forbiddenAdmin.status).toBe(403);

    // Promote user in DB and confirm admin route works
    await ctx.env.DB.prepare(`UPDATE user SET role = 'admin' WHERE username = 'customer01'`).run();
    const allowedAdmin = await app.fetch(
      new Request('http://localhost:8787/api/admin/dashboard', {
        headers: { Cookie: cookieHeader },
      }),
      ctx.env,
    );
    expect(allowedAdmin.status).toBe(200);
  });

  it('keeps public catalog free of supplier costs and enforces auth on orders', async () => {
    const ctx = createTestContext();
    const catalogRes = await app.fetch(new Request('http://localhost:8787/api/catalog/products'), ctx.env);
    expect(catalogRes.status).toBe(200);
    const raw = await catalogRes.text();
    expect(raw).not.toContain('costVnd');
    expect(raw).not.toContain('cost_vnd');

    const unauthOrders = await app.fetch(new Request('http://localhost:8787/api/orders'), ctx.env);
    expect(unauthOrders.status).toBe(401);
  });

  it('supports profile updates, admin price approval, and admin manual delivery', async () => {
    const ctx = createTestContext();
    await app.fetch(
      new Request('http://localhost:8787/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
        body: JSON.stringify({
          name: 'Admin User',
          email: 'admin2@example.com',
          username: 'admin02',
          password: 'Password123!',
        }),
      }),
      ctx.env,
    );
    await ctx.env.DB.prepare(`UPDATE user SET role = 'admin' WHERE username = 'admin02'`).run();

    const loginRes = await app.fetch(
      new Request('http://localhost:8787/api/auth/sign-in/username', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
        body: JSON.stringify({ username: 'admin02', password: 'Password123!' }),
      }),
      ctx.env,
    );
    const rawCookies = (loginRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.()
      ?? (loginRes.headers.get('set-cookie') ? [loginRes.headers.get('set-cookie')!] : []);
    const cookieHeader = rawCookies.map((c) => c.split(';')[0]).join('; ');

    const profileRes = await app.fetch(
      new Request('http://localhost:8787/api/account/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
        body: JSON.stringify({ name: 'Admin Updated', telegramChatId: '12345678' }),
      }),
      ctx.env,
    );
    expect(profileRes.status).toBe(200);

    await ctx.env.DB.prepare(
      `UPDATE products SET sale_status = 'paused_price_anomaly', pending_cost_vnd = 120000 WHERE id = 'prod_capcut_pro'`,
    ).run();
    const approveRes = await app.fetch(
      new Request('http://localhost:8787/api/admin/products/prod_capcut_pro/approve-price', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
        body: JSON.stringify({ priceVnd: 150_000 }),
      }),
      ctx.env,
    );
    expect(approveRes.status).toBe(200);
    const prodAfter = await ctx.env.DB.prepare('SELECT sale_status, cost_vnd, price_vnd FROM products WHERE id = ?1')
      .bind('prod_capcut_pro')
      .first<{ sale_status: string; cost_vnd: number; price_vnd: number }>();
    expect(prodAfter?.sale_status).toBe('active');
    expect(prodAfter?.cost_vnd).toBe(120_000);
    expect(prodAfter?.price_vnd).toBe(150_000);

    const adminRow = await ctx.env.DB.prepare(`SELECT id FROM user WHERE username = 'admin02'`).first<{ id: string }>();
    await ctx.env.DB.prepare('INSERT OR REPLACE INTO wallets (user_id, balance_vnd, created_at, updated_at) VALUES (?1, 300000, ?2, ?2)')
      .bind(adminRow!.id, Date.now())
      .run();
    const orderRes = await app.fetch(
      new Request('http://localhost:8787/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
        body: JSON.stringify({
          items: [{ productId: 'prod_canva_pro_upgrade', quantity: 1, customerInputValue: 'owner@canva.test' }],
          paymentMethod: 'wallet',
          idempotencyKey: 'manual_deliv_order_1',
        }),
      }),
      ctx.env,
    );
    expect(orderRes.status).toBe(201);
    const orderJson = (await orderRes.json()) as { order: { id: string; items: Array<{ id: string }> } };

    const deliverRes = await app.fetch(
      new Request(`http://localhost:8787/api/admin/orders/${orderJson.order.id}/manual-deliver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
        body: JSON.stringify({
          orderItemId: orderJson.order.items[0].id,
          payloads: ['Upgraded owner@canva.test successfully'],
        }),
      }),
      ctx.env,
    );
    expect(deliverRes.status).toBe(200);
    const ordAfter = await ctx.env.DB.prepare('SELECT status FROM orders WHERE id = ?1')
      .bind(orderJson.order.id)
      .first<{ status: string }>();
    expect(ordAfter?.status).toBe('delivered');
  });
});
