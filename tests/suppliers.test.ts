import { describe, expect, it, vi } from 'vitest';
import { createTestContext } from './helpers/testEnv.ts';
import { registerBuiltinAdapters } from '../workers/suppliers/adapters/builtin.ts';
import { getSupplierAdapter, registerSupplierAdapter } from '../workers/suppliers/registry.ts';
import { handleScheduledCron } from '../workers/cron.ts';
import { createOrder } from '../workers/services/orders.ts';
import {
  AUTO_SUPPLIER_OOS_REASON,
  syncActiveSupplierPrices,
} from '../workers/services/suppliers.ts';
import { creditWalletAtomic, getWalletBalance } from '../workers/services/wallet.ts';

describe('Multi-Supplier Orchestration & No-Auto-Refund Policy', () => {
  it('falls back to second supplier when first supplier is out of stock', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', username: 'u1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 100_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's1',
      idempotencyKey: 'sup_seed_1',
    });

    await ctx.seedSupplier({ id: 'sup1', code: 'first', adapterKey: 'mock_first' });
    await ctx.seedSupplier({ id: 'sup2', code: 'second', adapterKey: 'mock_second' });
    await ctx.seedOffer({ id: 'o1', productId: 'prod_capcut_pro', supplierId: 'sup1', externalProductId: 'cc1', priority: 1, costVnd: 40_000 });
    await ctx.seedOffer({ id: 'o2', productId: 'prod_capcut_pro', supplierId: 'sup2', externalProductId: 'cc2', priority: 2, costVnd: 42_000 });

    registerSupplierAdapter({
      adapterKey: 'mock_first',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: false, costVnd: 40_000, stockCount: 0, currency: 'VND', error: 'out of stock' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        throw new Error('Should not be called when unavailable');
      },
    });

    registerSupplierAdapter({
      adapterKey: 'mock_second',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 42_000, stockCount: 5, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder(_ctx, params) {
        expect(params.purchaseKey).toContain('td_');
        return {
          outcome: 'succeeded',
          supplierOrderId: 'SUP2-001',
          deliveredPayloads: ['capcut@mail.com|secret'],
          unitCostVnd: 42_000,
          totalCostVnd: 42_000,
        };
      },
    });

    const result = await createOrder(ctx.env, {
      userId: 'u1',
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'sup_fallback_key_1',
    });

    expect(result.ok).toBe(true);
    expect(result.order?.status).toBe('delivered');
    expect(result.order?.cost_total_vnd).toBe(42_000);
  });

  it('persists purchase_key before calling supplier and never buys twice on network timeout', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', username: 'u1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 100_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's2',
      idempotencyKey: 'sup_seed_2',
    });

    await ctx.seedSupplier({ id: 'sup1', code: 'flaky', adapterKey: 'mock_flaky' });
    await ctx.seedSupplier({ id: 'sup2', code: 'backup', adapterKey: 'mock_backup' });
    await ctx.seedOffer({ id: 'o1', productId: 'prod_capcut_pro', supplierId: 'sup1', externalProductId: 'cc1', priority: 1, costVnd: 40_000 });
    await ctx.seedOffer({ id: 'o2', productId: 'prod_capcut_pro', supplierId: 'sup2', externalProductId: 'cc2', priority: 2, costVnd: 42_000 });

    let backupCalled = false;
    registerSupplierAdapter({
      adapterKey: 'mock_flaky',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 40_000, stockCount: 5, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder(_ctx, params) {
        const persisted = await ctx.env.DB.prepare(
          'SELECT status FROM supplier_purchases WHERE purchase_key = ?1',
        )
          .bind(params.purchaseKey)
          .first<{ status: string }>();
        expect(persisted?.status).toBe('pending_call');
        throw new Error('ECONNRESET timeout after debit');
      },
    });

    registerSupplierAdapter({
      adapterKey: 'mock_backup',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 42_000, stockCount: 5, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        backupCalled = true;
        return { outcome: 'succeeded', deliveredPayloads: ['dup'] };
      },
    });

    const result = await createOrder(ctx.env, {
      userId: 'u1',
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'sup_uncertain_key_1',
    });

    expect(result.ok).toBe(true);
    expect(backupCalled).toBe(false);
    const purchases = await ctx.env.DB.prepare('SELECT status FROM supplier_purchases').all<{ status: string }>();
    expect(purchases.results).toHaveLength(1);
    expect(purchases.results[0].status).toBe('uncertain');

    const ticket = await ctx.env.DB.prepare(`SELECT category FROM tickets WHERE category = 'fulfillment_issue'`).first();
    expect(ticket).toBeTruthy();
  });

  it('creates fulfillment_issue ticket and NEVER auto-refunds when all suppliers fail', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', username: 'u1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 100_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's3',
      idempotencyKey: 'sup_seed_3',
    });

    await ctx.seedSupplier({ id: 'sup1', code: 'empty', adapterKey: 'mock_empty' });
    await ctx.seedOffer({ id: 'o1', productId: 'prod_capcut_pro', supplierId: 'sup1', externalProductId: 'cc1', priority: 1, costVnd: 40_000 });
    registerSupplierAdapter({
      adapterKey: 'mock_empty',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: false, costVnd: 40_000, stockCount: 0, currency: 'VND', error: 'sold out' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'sold out' };
      },
    });

    const result = await createOrder(ctx.env, {
      userId: 'u1',
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'sup_all_fail_1',
    });

    expect(result.ok).toBe(true);
    // Wallet stays debited (50,000 remaining) — NO automatic refund!
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(50_000);
    const ticket = await ctx.env.DB.prepare(`SELECT category, status FROM tickets WHERE category = 'fulfillment_issue'`).first<{ category: string; status: string }>();
    expect(ticket?.status).toBe('open');
  });

  it('auto-marks product out_of_stock once, alerts Telegram, and auto-restocks only when not manually paused', async () => {
    const ctx = createTestContext();
    await ctx.seedSupplier({ id: 'sup1', code: 's1', adapterKey: 'mock_stock_sync' });
    await ctx.seedOffer({
      id: 'o1',
      productId: 'prod_capcut_pro',
      supplierId: 'sup1',
      externalProductId: 'cc1',
      priority: 1,
      costVnd: 42_000,
    });

    let currentStock = 0;
    let available = false;
    registerSupplierAdapter({
      adapterKey: 'mock_stock_sync',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return {
          available,
          costVnd: 42_000,
          originalPrice: 1.65,
          stockCount: currentStock,
          currency: 'USD',
          externalProductName: 'CapCut Pro Supplier',
        };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'unused' };
      },
    });

    await syncActiveSupplierPrices(ctx.env, 1_000_000);
    const afterOos = await ctx.env.DB.prepare(
      'SELECT sale_status, pause_reason FROM products WHERE id = ?1',
    )
      .bind('prod_capcut_pro')
      .first<{ sale_status: string; pause_reason: string | null }>();
    expect(afterOos).toEqual({ sale_status: 'out_of_stock', pause_reason: AUTO_SUPPLIER_OOS_REASON });
    expect(ctx.alerts.filter((a) => a.includes('SẢN PHẨM TỰ CHUYỂN HẾT HÀNG'))).toHaveLength(1);

    await syncActiveSupplierPrices(ctx.env, 1_060_000);
    expect(ctx.alerts.filter((a) => a.includes('SẢN PHẨM TỰ CHUYỂN HẾT HÀNG'))).toHaveLength(1);

    currentStock = 8;
    available = true;
    await syncActiveSupplierPrices(ctx.env, 1_120_000);
    const afterRestock = await ctx.env.DB.prepare(
      'SELECT sale_status, pause_reason FROM products WHERE id = ?1',
    )
      .bind('prod_capcut_pro')
      .first<{ sale_status: string; pause_reason: string | null }>();
    expect(afterRestock).toEqual({ sale_status: 'active', pause_reason: null });
    expect(ctx.alerts.filter((a) => a.includes('CÓ HÀNG TRỞ LẠI · ĐÃ MỞ BÁN'))).toHaveLength(1);

    const savedOffer = await ctx.env.DB.prepare(
      'SELECT stock_count, original_price, original_currency, external_product_name FROM product_offers WHERE id = ?1',
    )
      .bind('o1')
      .first<{ stock_count: number; original_price: number; original_currency: string; external_product_name: string }>();
    expect(savedOffer).toEqual({
      stock_count: 8,
      original_price: 1.65,
      original_currency: 'USD',
      external_product_name: 'CapCut Pro Supplier',
    });

    await ctx.env.DB.prepare(
      `UPDATE products SET sale_status = 'out_of_stock', pause_reason = NULL WHERE id = 'prod_capcut_pro'`,
    ).run();
    await syncActiveSupplierPrices(ctx.env, 1_180_000);
    const afterManualKeep = await ctx.env.DB.prepare(
      'SELECT sale_status FROM products WHERE id = ?1',
    )
      .bind('prod_capcut_pro')
      .first<{ sale_status: string }>();
    expect(afterManualKeep?.sale_status).toBe('out_of_stock');
  });

  it('keeps product active via backup offer and sends fallback Telegram alert only on transition', async () => {
    const ctx = createTestContext();
    await ctx.seedSupplier({ id: 'sup1', code: 'primary_s', adapterKey: 'mock_pri' });
    await ctx.seedSupplier({ id: 'sup2', code: 'backup_s', adapterKey: 'mock_bak' });
    await ctx.seedOffer({
      id: 'o1',
      productId: 'prod_capcut_pro',
      supplierId: 'sup1',
      externalProductId: 'cc1',
      priority: 1,
      costVnd: 42_000,
    });
    await ctx.seedOffer({
      id: 'o2',
      productId: 'prod_capcut_pro',
      supplierId: 'sup2',
      externalProductId: 'cc2',
      priority: 2,
      costVnd: 44_000,
    });

    registerSupplierAdapter({
      adapterKey: 'mock_pri',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: false, costVnd: 42_000, stockCount: 0, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'oos' };
      },
    });
    registerSupplierAdapter({
      adapterKey: 'mock_bak',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: true, costVnd: 44_000, stockCount: 5, currency: 'VND' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'unused' };
      },
    });

    await syncActiveSupplierPrices(ctx.env, 2_000_000);
    const prod = await ctx.env.DB.prepare('SELECT sale_status, cost_vnd FROM products WHERE id = ?1')
      .bind('prod_capcut_pro')
      .first<{ sale_status: string; cost_vnd: number }>();
    expect(prod?.sale_status).toBe('active');
    expect(prod?.cost_vnd).toBe(44_000);
    expect(ctx.alerts.filter((a) => a.includes('ĐANG DÙNG NGUỒN NCC DỰ PHÒNG'))).toHaveLength(1);

    await syncActiveSupplierPrices(ctx.env, 2_060_000);
    expect(ctx.alerts.filter((a) => a.includes('ĐANG DÙNG NGUỒN NCC DỰ PHÒNG'))).toHaveLength(1);
  });

  it('does not falsely mark product out_of_stock or zero cost on transient supplier error', async () => {
    const ctx = createTestContext();
    await ctx.seedSupplier({ id: 'sup1', code: 'flaky_sync', adapterKey: 'mock_transient' });
    await ctx.seedOffer({
      id: 'o1',
      productId: 'prod_capcut_pro',
      supplierId: 'sup1',
      externalProductId: 'cc1',
      priority: 1,
      costVnd: 42_000,
    });

    registerSupplierAdapter({
      adapterKey: 'mock_transient',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return {
          available: false,
          costVnd: 0,
          stockCount: null,
          currency: 'USD',
          transientError: true,
          error: 'Supplier HTTP 502',
        };
      },
      async getBalance() {
        return { ok: false, balanceVnd: 0 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'unused' };
      },
    });

    await syncActiveSupplierPrices(ctx.env, 3_000_000);
    const prod = await ctx.env.DB.prepare('SELECT sale_status, cost_vnd FROM products WHERE id = ?1')
      .bind('prod_capcut_pro')
      .first<{ sale_status: string; cost_vnd: number }>();
    const offer = await ctx.env.DB.prepare('SELECT cost_vnd, last_error FROM product_offers WHERE id = ?1')
      .bind('o1')
      .first<{ cost_vnd: number; last_error: string | null }>();
    expect(prod).toEqual({ sale_status: 'active', cost_vnd: 42_000 });
    expect(offer).toEqual({ cost_vnd: 42_000, last_error: 'Supplier HTTP 502' });
    expect(ctx.alerts).toHaveLength(0);
  });

  it('updates offer stock and marks product out_of_stock immediately during purchaseFromOffers when all suppliers are out', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', username: 'u1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 100_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'oos_rt',
      idempotencyKey: 'oos_rt_seed',
    });
    await ctx.seedSupplier({ id: 'sup1', code: 'empty_rt', adapterKey: 'mock_empty_rt' });
    await ctx.seedOffer({
      id: 'o1',
      productId: 'prod_capcut_pro',
      supplierId: 'sup1',
      externalProductId: 'cc1',
      priority: 1,
      costVnd: 40_000,
    });
    registerSupplierAdapter({
      adapterKey: 'mock_empty_rt',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: false, costVnd: 40_000, stockCount: 0, currency: 'VND', error: 'sold out' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 500_000 };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'sold out' };
      },
    });

    const result = await createOrder(ctx.env, {
      userId: 'u1',
      items: [{ productId: 'prod_capcut_pro', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'oos_rt_order_1',
    });
    expect(result.ok).toBe(true);
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(50_000);
    const prod = await ctx.env.DB.prepare('SELECT sale_status FROM products WHERE id = ?1')
      .bind('prod_capcut_pro')
      .first<{ sale_status: string }>();
    expect(prod?.sale_status).toBe('out_of_stock');
    expect(ctx.alerts.some((a) => a.includes('HẾT NGUỒN NCC KHI GIAO ĐƠN'))).toBe(true);
  });

  it('parses boolean availability, dual VND+USD price, and transient error cleanly in factory adapter', async () => {
    const originalFetch = globalThis.fetch;
    try {
      registerBuiltinAdapters();
      const adapter = getSupplierAdapter('aitools')!;

      globalThis.fetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            products: [
              {
                id: 'sku_dual',
                name: 'Dual Currency Item',
                description: 'Full detail from supplier',
                price_vnd: 50_000,
                price_usd: '$1.99',
                availability: { available: true },
              },
              {
                id: 'sku_oos',
                name: 'Sold Out Item',
                price_usd: 2.5,
                stock: 0,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ) as typeof fetch;

      const items = await adapter.listCatalog!({
        baseUrl: 'https://aitools.test',
        apiKey: 'k',
        usdVndRate: 25_500,
      });
      expect(items[0]).toMatchObject({
        externalProductId: 'sku_dual',
        costVnd: 50_000,
        originalPrice: 1.99,
        originalPriceUsd: 1.99,
        currency: 'USD',
        stockCount: null,
        available: true,
        description: 'Full detail from supplier',
      });
      expect(items[1]).toMatchObject({
        externalProductId: 'sku_oos',
        stockCount: 0,
        available: false,
      });

      globalThis.fetch = vi.fn(async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch;
      const quoteErr = await adapter.quoteProduct(
        { baseUrl: 'https://aitools.test', apiKey: 'k', usdVndRate: 25_500 },
        'sku_dual',
      );
      expect(quoteErr.transientError).toBe(true);
      expect(quoteErr.stockCount).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('syncs active supplier balances during the 15-minute scheduled cron', async () => {
    const ctx = createTestContext();
    await ctx.seedSupplier({ id: 'sup_cron_bal', code: 'cronbal', adapterKey: 'mock_cron_bal' });
    await ctx.env.DB.prepare(
      `UPDATE suppliers SET balance_vnd = 0, last_synced_at = NULL WHERE id = 'sup_cron_bal'`,
    ).run();

    registerSupplierAdapter({
      adapterKey: 'mock_cron_bal',
      capabilityGroup: 'key_and_lookup',
      async quoteProduct() {
        return { available: false, costVnd: 0, stockCount: 0, currency: 'USD' };
      },
      async getBalance() {
        return { ok: true, balanceVnd: 382_500, originalBalance: 15, currency: 'USD' };
      },
      async createOrder() {
        return { outcome: 'failed', error: 'unused' };
      },
    });

    const scheduledMs = Date.UTC(2026, 11, 31, 10, 15, 0);
    await handleScheduledCron(ctx.env, '*/15 * * * *', scheduledMs);

    const row = await ctx.env.DB.prepare(
      'SELECT balance_vnd, balance_original, balance_currency, balance_error, last_synced_at FROM suppliers WHERE id = ?1',
    )
      .bind('sup_cron_bal')
      .first<{
        balance_vnd: number;
        balance_original: number;
        balance_currency: string;
        balance_error: string | null;
        last_synced_at: number;
      }>();
    expect(row).toEqual({
      balance_vnd: 382_500,
      balance_original: 15,
      balance_currency: 'USD',
      balance_error: null,
      last_synced_at: scheduledMs,
    });
  });
});
