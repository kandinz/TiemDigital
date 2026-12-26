import { describe, expect, it } from 'vitest';
import { createTestContext } from './helpers/testEnv.ts';
import { registerSupplierAdapter } from '../workers/suppliers/registry.ts';
import { createOrder } from '../workers/services/orders.ts';
import { creditWalletAtomic, getWalletBalance } from '../workers/services/wallet.ts';

describe('Multi-Supplier Orchestration & No-Auto-Refund Policy', () => {
  it('falls back to second supplier when first supplier is out of stock', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', email: 'u1@test.com', username: 'u1' });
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
    await ctx.seedUser({ id: 'u1', email: 'u1@test.com', username: 'u1' });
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
    await ctx.seedUser({ id: 'u1', email: 'u1@test.com', username: 'u1' });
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
});
