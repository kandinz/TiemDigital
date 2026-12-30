import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compareCatalogItems } from '../src/lib/supplierCatalog.ts';
import { Browser } from './helpers/client.ts';
import { FakeHub } from './helpers/fakeHub.ts';
import { createTestContext, type TestContext } from './helpers/testEnv.ts';

interface ListedItem {
  id: string;
  payload: string | null;
  costVnd: number;
  status: string;
  orderCode: string | null;
}

describe('Admin stock item management', () => {
  const originalFetch = globalThis.fetch;
  let ctx: TestContext;
  let admin: Browser;
  let customer: Browser;

  beforeEach(async () => {
    ctx = createTestContext();
    const hub = new FakeHub();
    globalThis.fetch = hub.fetch as typeof fetch;
    hub.addUser('adm_1', { preferred_username: 'admin', role: 'admin' });
    hub.addUser('usr_1', { preferred_username: 'khach1', role: 'user' });
    admin = new Browser(ctx);
    await admin.signIn(hub, 'adm_1');
    customer = new Browser(ctx);
    await customer.signIn(hub, 'usr_1');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const importLines = (linesText: string, productId = 'prod_chatgpt_plus') =>
    admin.sendJson('POST', '/api/admin/stock/import', { productId, costVnd: 1000, linesText });

  const list = async (query = ''): Promise<{ items: ListedItem[]; total: number }> => {
    const res = await admin.send(`/api/admin/stock/items${query}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    return res.json();
  };

  const markSold = (id: string) =>
    ctx.env.DB.prepare("UPDATE stock_items SET status = 'sold' WHERE id = ?1").bind(id).run();

  it('lists decrypted items with product, status, search and page filters', async () => {
    expect((await importLines('alpha@test.com|pw1\nbeta@test.com|pw2\ngamma@test.com|pw3')).status).toBe(201);
    expect((await importLines('WIN-KEY-1', 'prod_win11_pro')).status).toBe(201);
    expect((await importLines('x', 'prod_missing')).status).toBe(404);

    expect((await list()).total).toBe(4);
    expect((await list('?productId=prod_win11_pro')).items.map((i) => i.payload)).toEqual(['WIN-KEY-1']);

    const found = await list('?q=BETA');
    expect(found.total).toBe(1);
    expect(found.items[0].payload).toBe('beta@test.com|pw2');

    const secondPage = await list('?productId=prod_chatgpt_plus&pageSize=2&page=2');
    expect(secondPage.total).toBe(3);
    expect(secondPage.items).toHaveLength(1);

    await markSold(found.items[0].id);
    expect((await list('?status=sold')).items.map((i) => i.id)).toEqual([found.items[0].id]);
    expect((await admin.send('/api/admin/stock/items?status=bogus')).status).toBe(400);
  });

  it('still lists an item whose payload cannot be decrypted', async () => {
    await importLines('alpha');
    await ctx.env.DB.prepare("UPDATE stock_items SET payload_encrypted = 'broken'").run();
    expect((await list()).items).toMatchObject([{ payload: null }]);
  });

  it('edits unsold items, keeps them encrypted, and locks sold ones', async () => {
    await importLines('old@test.com|pw');
    const [{ id }] = (await list()).items;

    const edited = await admin.sendJson('PATCH', `/api/admin/stock/items/${id}`, {
      payload: 'new@test.com|secret',
      costVnd: 2500,
      status: 'defective',
    });
    expect(edited.status).toBe(200);
    expect((await list()).items[0]).toMatchObject({
      payload: 'new@test.com|secret',
      costVnd: 2500,
      status: 'defective',
    });

    const row = await ctx.env.DB.prepare('SELECT payload_encrypted FROM stock_items WHERE id = ?1')
      .bind(id)
      .first<{ payload_encrypted: string }>();
    expect(row!.payload_encrypted).not.toContain('secret');
    const audit = await ctx.env.DB.prepare(
      "SELECT metadata_json FROM audit_logs WHERE action = 'stock_item_updated'",
    ).first<{ metadata_json: string }>();
    expect(audit!.metadata_json).not.toContain('secret');

    expect((await admin.sendJson('PATCH', `/api/admin/stock/items/${id}`, {})).status).toBe(400);
    expect((await admin.sendJson('PATCH', `/api/admin/stock/items/${id}`, { status: 'sold' })).status).toBe(400);
    expect((await admin.sendJson('PATCH', '/api/admin/stock/items/stk_none', { costVnd: 1 })).status).toBe(404);

    await markSold(id);
    expect((await admin.sendJson('PATCH', `/api/admin/stock/items/${id}`, { payload: 'x' })).status).toBe(409);
    expect((await list()).items[0].payload).toBe('new@test.com|secret');
  });

  it('changes status and deletes in bulk while skipping sold items', async () => {
    await importLines('one\ntwo\nthree');
    const ids = (await list()).items.map((i) => i.id);
    await markSold(ids[0]);

    const marked = await admin.sendJson('POST', '/api/admin/stock/items/bulk', { ids, action: 'mark_defective' });
    expect(await marked.json()).toMatchObject({ affected: 2, skipped: 1 });
    expect((await list('?status=defective')).total).toBe(2);

    const deleted = await admin.sendJson('POST', '/api/admin/stock/items/bulk', { ids, action: 'delete' });
    expect(await deleted.json()).toMatchObject({ affected: 2, skipped: 1 });
    expect((await list()).items.map((i) => i.id)).toEqual([ids[0]]);
  });

  it('rejects customers', async () => {
    expect((await customer.send('/api/admin/stock/items')).status).toBe(403);
    expect(
      (await customer.sendJson('POST', '/api/admin/stock/items/bulk', { ids: ['x'], action: 'delete' })).status,
    ).toBe(403);
  });
});

describe('compareCatalogItems', () => {
  it('puts in-stock items first, then cheapest, with unpriced items after priced ones', () => {
    const item = (name: string, costVnd: number, stockCount: number | null, available = true) => ({
      name,
      costVnd,
      stockCount,
      available,
    });
    const sorted = [
      item('Hết hàng rẻ', 100, 0),
      item('Còn hàng đắt', 9000, 5),
      item('Chưa báo giá', 0, 5),
      item('Ngừng bán', 50, 10, false),
      item('Còn hàng rẻ', 2000, 1),
      item('Không rõ tồn', 3000, null),
    ].sort(compareCatalogItems);
    expect(sorted.map((i) => i.name)).toEqual([
      'Còn hàng rẻ',
      'Không rõ tồn',
      'Còn hàng đắt',
      'Chưa báo giá',
      'Ngừng bán',
      'Hết hàng rẻ',
    ]);
  });
});
