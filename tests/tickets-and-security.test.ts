import { describe, expect, it } from 'vitest';
import { createTestContext } from './helpers/testEnv.ts';
import { encryptSecret } from '../workers/lib/crypto.ts';
import { createOrder, toCustomerOrderDetail } from '../workers/services/orders.ts';
import {
  createCustomerTicket,
  getTicketAttachment,
  resolveTicket,
  uploadTicketAttachment,
} from '../workers/services/tickets.ts';
import { creditWalletAtomic, getWalletBalance } from '../workers/services/wallet.ts';

describe('Tickets, Concurrency Safety, Warranty & Tenant Isolation', () => {
  it('blocks two admins from crediting the same ticket concurrently (executes exactly once)', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'custA', email: 'a@test.com', username: 'custA' });
    await ctx.seedUser({ id: 'adm1', email: 'adm1@test.com', username: 'adm1', role: 'admin' });
    await ctx.seedUser({ id: 'adm2', email: 'adm2@test.com', username: 'adm2', role: 'admin' });

    const created = await createCustomerTicket(ctx.env, {
      userId: 'custA',
      category: 'general_support',
      subject: 'Need manual review',
      description: 'Please check my transaction and adjust manually if verified.',
    });
    expect(created.ok).toBe(true);

    const [r1, r2] = await Promise.all([
      resolveTicket(ctx.env, {
        ticketId: created.ticket!.id,
        adminId: 'adm1',
        action: 'manual_wallet_credit',
        creditVnd: 150_000,
        resolutionNote: 'Approved by admin 1',
      }),
      resolveTicket(ctx.env, {
        ticketId: created.ticket!.id,
        adminId: 'adm2',
        action: 'manual_wallet_credit',
        creditVnd: 150_000,
        resolutionNote: 'Approved by admin 2',
      }),
    ]);

    expect([r1, r2].filter((r) => r.ok)).toHaveLength(1);
    expect([r1, r2].filter((r) => !r.ok && r.statusCode === 409)).toHaveLength(1);
    expect(await getWalletBalance(ctx.env.DB, 'custA')).toBe(150_000);
  });

  it('denies Customer A from reading Customer B private R2 ticket attachment and hides cost/supplier from customer order DTO', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'custA', email: 'a@test.com', username: 'custA' });
    await ctx.seedUser({ id: 'custB', email: 'b@test.com', username: 'custB' });

    await creditWalletAtomic(ctx.env.DB, {
      userId: 'custB',
      amountVnd: 400_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's',
      idempotencyKey: 'sec_seed_b',
    });

    const enc = await encryptSecret('b-account@mail.com|secret', ctx.env.DELIVERY_KEY);
    await ctx.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
       VALUES ('stkB', 'prod_chatgpt_plus', ?1, 280000, 'available', ?2)`,
    )
      .bind(enc, Date.now())
      .run();

    const ord = await createOrder(ctx.env, {
      userId: 'custB',
      items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'cust_b_order_1',
    });
    const dto = await toCustomerOrderDetail(ctx.env, ord.order!);
    const json = JSON.stringify(dto);
    expect(json).not.toContain('costVnd');
    expect(json).not.toContain('cost_vnd');
    expect(json).not.toContain('supplierId');
    expect(json).not.toContain('supplier_id');

    const unitId = String((dto.items[0].deliveredUnits[0] as { id: string }).id);
    const claim = await createCustomerTicket(ctx.env, {
      userId: 'custB',
      category: 'warranty_claim',
      subject: 'Login issue',
      description: 'Cannot log in to account provided.',
      deliveredItemId: unitId,
    });
    expect(claim.ok).toBe(true);

    // Duplicate open warranty claim for same unit must be blocked
    const dupClaim = await createCustomerTicket(ctx.env, {
      userId: 'custB',
      category: 'warranty_claim',
      subject: 'Second claim',
      description: 'Duplicate claim should fail.',
      deliveredItemId: unitId,
    });
    expect(dupClaim.ok).toBe(false);
    expect(dupClaim.statusCode).toBe(409);

    const uploaded = await uploadTicketAttachment(ctx.env, {
      ticketId: claim.ticket!.id,
      userId: 'custB',
      userRole: 'customer',
      fileName: 'proof.png',
      contentType: 'image/png',
      bytes: new Uint8Array([137, 80, 78, 71]),
    });
    expect(uploaded.ok).toBe(true);

    const denied = await getTicketAttachment(ctx.env, {
      ticketId: claim.ticket!.id,
      attachmentId: String(uploaded.attachment!.id),
      requesterId: 'custA',
      requesterRole: 'customer',
    });
    expect(denied.ok).toBe(false);
    expect(denied.statusCode).toBe(403);
  });

  it('preserves original warranty_expires_at when replacing a defective item', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'custB', email: 'b@test.com', username: 'custB' });
    await ctx.seedUser({ id: 'adm', email: 'adm@test.com', username: 'adm', role: 'admin' });

    await creditWalletAtomic(ctx.env.DB, {
      userId: 'custB',
      amountVnd: 400_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's',
      idempotencyKey: 'warr_seed',
    });
    const enc = await encryptSecret('orig@mail.com|pw', ctx.env.DELIVERY_KEY);
    await ctx.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
       VALUES ('stkOrig', 'prod_chatgpt_plus', ?1, 280000, 'available', ?2)`,
    )
      .bind(enc, Date.now())
      .run();

    const ord = await createOrder(ctx.env, {
      userId: 'custB',
      items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 'warr_ord_1',
    });
    const origUnit = await ctx.env.DB.prepare('SELECT id, warranty_expires_at FROM delivered_items WHERE order_id = ?1')
      .bind(ord.order!.id)
      .first<{ id: string; warranty_expires_at: number }>();

    const claim = await createCustomerTicket(ctx.env, {
      userId: 'custB',
      category: 'warranty_claim',
      subject: 'Account locked',
      description: 'Locked after 2 days',
      deliveredItemId: origUnit!.id,
    });

    const resolved = await resolveTicket(ctx.env, {
      ticketId: claim.ticket!.id,
      adminId: 'adm',
      action: 'replace_manual',
      replacementPayloads: ['new@mail.com|pw2'],
      resolutionNote: 'Replaced with fresh account',
    });
    expect(resolved.ok).toBe(true);
    expect(resolved.replacedItemId).toBeTruthy();

    const newUnit = await ctx.env.DB.prepare('SELECT warranty_expires_at FROM delivered_items WHERE id = ?1')
      .bind(resolved.replacedItemId!)
      .first<{ warranty_expires_at: number }>();
    expect(newUnit?.warranty_expires_at).toBe(origUnit!.warranty_expires_at);
  });
});
