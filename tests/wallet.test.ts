import { describe, expect, it } from 'vitest';
import { withLatency } from './helpers/mockD1.ts';
import { createTestContext } from './helpers/testEnv.ts';
import { createOrder } from '../workers/services/orders.ts';
import { creditWalletAtomic, debitWalletAtomic, getWalletBalance, reconcileWallets } from '../workers/services/wallet.ts';
import { encryptSecret } from '../workers/lib/crypto.ts';

describe('Wallet & Immutable Ledger', () => {
  it('double-click concurrent wallet checkout creates 1 order and debits once', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', username: 'user1' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u1',
      amountVnd: 500_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'seed',
      idempotencyKey: 'seed_u1',
    });

    const enc = await encryptSecret('acc1@mail.com|pass1', ctx.env.DELIVERY_KEY);
    await ctx.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
       VALUES ('stk1', 'prod_chatgpt_plus', ?1, 280000, 'available', ?2)`,
    )
      .bind(enc, Date.now())
      .run();

    const [r1, r2] = await Promise.all([
      createOrder(ctx.env, {
        userId: 'u1',
        items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
        paymentMethod: 'wallet',
        idempotencyKey: 'same_click_key_1234',
      }),
      createOrder(ctx.env, {
        userId: 'u1',
        items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
        paymentMethod: 'wallet',
        idempotencyKey: 'same_click_key_1234',
      }),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r1.order?.id).toBe(r2.order?.id);

    const orderCount = await ctx.env.DB.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE user_id = ?1')
      .bind('u1')
      .first<{ cnt: number }>();
    expect(orderCount?.cnt).toBe(1);
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(500_000 - 349_000);
  });

  it('two concurrent distinct orders when balance only covers one lets exactly one succeed and never goes negative', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u2', username: 'user2' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u2',
      amountVnd: 350_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'seed',
      idempotencyKey: 'seed_u2',
    });

    const [r1, r2] = await Promise.all([
      createOrder(ctx.env, {
        userId: 'u2',
        items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
        paymentMethod: 'wallet',
        idempotencyKey: 'order_key_A_123456',
      }),
      createOrder(ctx.env, {
        userId: 'u2',
        items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
        paymentMethod: 'wallet',
        idempotencyKey: 'order_key_B_123456',
      }),
    ]);

    const okCount = [r1, r2].filter((r) => r.ok).length;
    const failCount = [r1, r2].filter((r) => !r.ok && r.statusCode === 402).length;
    expect(okCount).toBe(1);
    expect(failCount).toBe(1);
    expect(await getWalletBalance(ctx.env.DB, 'u2')).toBe(1_000);
  });

  it('enforces strict wallet_ledger immutability via SQLite triggers and passes reconciliation', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u3', username: 'user3' });
    const res = await creditWalletAtomic(ctx.env.DB, {
      userId: 'u3',
      amountVnd: 100_000,
      entryType: 'topup',
      referenceType: 'test',
      referenceId: 'r1',
      idempotencyKey: 'led_immut_1',
    });

    await expect(
      ctx.env.DB.prepare('UPDATE wallet_ledger SET amount_vnd = 999999 WHERE id = ?1')
        .bind(res.ledgerEntry.id)
        .run(),
    ).rejects.toThrow(/immutable/i);

    await expect(
      ctx.env.DB.prepare('DELETE FROM wallet_ledger WHERE id = ?1').bind(res.ledgerEntry.id).run(),
    ).rejects.toThrow(/immutable/i);

    const report = await reconcileWallets(ctx.env.DB);
    expect(report.ok).toBe(true);
    expect(report.mismatches).toHaveLength(0);
    expect(report.negativeWallets).toBe(0);
  });

  it('applies a debit or credit once when the same key arrives twice at the same time', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u4', username: 'user4' });
    const db = withLatency(ctx.env.DB);
    const base = { userId: 'u4', referenceType: 'test', referenceId: 'same' };
    const credit = () =>
      creditWalletAtomic(db, { ...base, amountVnd: 300_000, entryType: 'admin_credit', idempotencyKey: 'same_credit' });
    const debit = () => debitWalletAtomic(db, { ...base, amountVnd: 100_000, idempotencyKey: 'same_debit' });

    const credits = await Promise.all([credit(), credit(), credit()]);
    expect(credits.map((r) => r.replayed).sort()).toEqual([false, true, true]);
    expect(await getWalletBalance(ctx.env.DB, 'u4')).toBe(300_000);

    const debits = await Promise.all([debit(), debit(), debit()]);
    expect(debits.every((r) => r.ok && r.balanceAfterVnd === 200_000)).toBe(true);
    expect(debits.map((r) => r.replayed).sort()).toEqual([false, true, true]);
    expect(await getWalletBalance(ctx.env.DB, 'u4')).toBe(200_000);
    expect((await reconcileWallets(ctx.env.DB)).ok).toBe(true);
  });

  it('refuses a debit larger than the balance without touching the ledger', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u5', username: 'user5' });
    const result = await debitWalletAtomic(ctx.env.DB, {
      userId: 'u5',
      amountVnd: 1,
      referenceType: 'test',
      referenceId: 'poor',
      idempotencyKey: 'poor_debit',
    });
    expect(result).toEqual({ ok: false, reason: 'insufficient_balance', balanceAfterVnd: 0 });
    const ledger = await ctx.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM wallet_ledger WHERE user_id = 'u5'`).first<{ cnt: number }>();
    expect(ledger?.cnt).toBe(0);
  });

  it('creates one order when the same checkout arrives twice over a slow database', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u6', username: 'user6' });
    await creditWalletAtomic(ctx.env.DB, {
      userId: 'u6',
      amountVnd: 1_000_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'seed',
      idempotencyKey: 'seed_u6',
    });
    const env = { ...ctx.env, DB: withLatency(ctx.env.DB) };
    const checkout = () =>
      createOrder(env, {
        userId: 'u6',
        items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
        paymentMethod: 'wallet',
        idempotencyKey: 'slow_click_key_1234',
      });
    const [r1, r2] = await Promise.all([checkout(), checkout()]);
    expect(r1.order?.id).toBeTruthy();
    expect(r1.order?.id).toBe(r2.order?.id);
    expect(await getWalletBalance(ctx.env.DB, 'u6')).toBe(1_000_000 - 349_000);
  });
});
