import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerBuiltinAdapters } from '../workers/suppliers/adapters/builtin.ts';
import { decryptSecret } from '../workers/lib/crypto.ts';
import { Browser } from './helpers/client.ts';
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
});
