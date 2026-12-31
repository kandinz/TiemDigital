import { describe, expect, it } from 'vitest';
import { createTestContext } from './helpers/testEnv.ts';
import { encryptSecret } from '../workers/lib/crypto.ts';
import { createOrder, toCustomerOrderDetail } from '../workers/services/orders.ts';
import { setAlertTransport } from '../workers/services/notifications.ts';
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
    await ctx.seedUser({ id: 'custA', username: 'custA' });
    await ctx.seedUser({ id: 'adm1', username: 'adm1', role: 'admin' });
    await ctx.seedUser({ id: 'adm2', username: 'adm2', role: 'admin' });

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
    await ctx.seedUser({ id: 'custA', username: 'custA' });
    await ctx.seedUser({ id: 'custB', username: 'custB' });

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
    await ctx.seedUser({ id: 'custB', username: 'custB' });
    await ctx.seedUser({ id: 'adm', username: 'adm', role: 'admin' });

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

  it('includes full customer inputs, order context, Vietnamese reason, and full description in warranty ticket alert', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'custW', username: 'nguyenvana', name: 'Nguyen Van A' });

    await creditWalletAtomic(ctx.env.DB, {
      userId: 'custW',
      amountVnd: 500_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 'w_alert',
      idempotencyKey: 'w_alert_seed',
    });
    const enc = await encryptSecret('acct@example.test|pw', ctx.env.DELIVERY_KEY);
    await ctx.env.DB.prepare(
      `INSERT INTO stock_items (id, product_id, payload_encrypted, cost_vnd, status, created_at)
       VALUES ('stkAlert', 'prod_chatgpt_plus', ?1, 280000, 'available', ?2)`,
    )
      .bind(enc, Date.now())
      .run();

    const ord = await createOrder(ctx.env, {
      userId: 'custW',
      items: [
        {
          productId: 'prod_chatgpt_plus',
          quantity: 1,
          customerInputValue: 'email_nangcap@example.test\nPass_tam: Abc123',
        },
      ],
      paymentMethod: 'wallet',
      idempotencyKey: 'w_alert_ord_1',
      customerNote: 'Giao giúp giờ hành chính\nLiên hệ trước khi đổi',
    });
    const unit = await ctx.env.DB.prepare('SELECT id FROM delivered_items WHERE order_id = ?1')
      .bind(ord.order!.id)
      .first<{ id: string }>();
    const orderItem = await ctx.env.DB.prepare('SELECT product_name FROM order_items WHERE order_id = ?1')
      .bind(ord.order!.id)
      .first<{ product_name: string }>();

    const longDetails = `Chi tiết <lỗi> & "mã"\n${'x'.repeat(650)}`;
    ctx.alerts.length = 0;

    const claim = await createCustomerTicket(ctx.env, {
      userId: 'custW',
      category: 'warranty_claim',
      subject: 'Không vào được tài khoản',
      description: longDetails,
      reasonCode: 'login_failed',
      orderId: ord.order!.id,
      deliveredItemId: unit!.id,
    });
    expect(claim.ok).toBe(true);
    expect(ctx.alerts).toHaveLength(1);

    const alert = ctx.alerts[0];
    expect(alert).toContain(`• <b>Mã ticket:</b> <code>${claim.ticket!.ticket_code}</code>`);
    expect(alert).toContain('• <b>Khách hàng:</b> Nguyen Van A (nguyenvana)');
    expect(alert).toContain(`• <b>Mã đơn:</b> <code>${ord.order!.order_code}</code>`);
    expect(alert).toContain(`• <b>Sản phẩm:</b> ${orderItem!.product_name}`);
    expect(alert).toContain(
      '• <b>Thông tin đơn:</b>\nemail_nangcap@example.test\nPass_tam: Abc123',
    );
    expect(alert).toContain(
      '• <b>Ghi chú đơn:</b>\nGiao giúp giờ hành chính\nLiên hệ trước khi đổi',
    );
    expect(alert).toContain('• <b>Lý do:</b> Không đăng nhập được / sai mật khẩu');
    expect(alert).toContain('• <b>Tiêu đề:</b> Không vào được tài khoản');
    expect(alert).toContain(
      `• <b>Mô tả lỗi:</b>\nChi tiết &lt;lỗi&gt; &amp; &quot;mã&quot;\n${'x'.repeat(650)}`,
    );
  });

  it('includes customer info and full content for general support without leaking foreign order codes', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'cust1', username: 'cust_one', name: 'cust_one' });
    await ctx.seedUser({ id: 'cust2', username: 'cust_two', name: 'Customer Two' });

    await creditWalletAtomic(ctx.env.DB, {
      userId: 'cust1',
      amountVnd: 500_000,
      entryType: 'admin_credit',
      referenceType: 'test',
      referenceId: 's_alert',
      idempotencyKey: 's_alert_seed',
    });
    const ord = await createOrder(ctx.env, {
      userId: 'cust1',
      items: [{ productId: 'prod_chatgpt_plus', quantity: 1 }],
      paymentMethod: 'wallet',
      idempotencyKey: 's_alert_ord_1',
    });

    const body = `Nội dung hỗ trợ dòng 1\n${'z'.repeat(600)}`;
    ctx.alerts.length = 0;

    const support = await createCustomerTicket(ctx.env, {
      userId: 'cust2',
      category: 'general_support',
      subject: 'Hỏi cách gia hạn',
      description: body,
      orderId: ord.order!.id,
    });
    expect(support.ok).toBe(true);
    expect(ctx.alerts).toHaveLength(1);

    const alert = ctx.alerts[0];
    expect(alert).toContain('• <b>Khách hàng:</b> Customer Two (cust_two)');
    expect(alert).toContain('• <b>Tiêu đề:</b> Hỏi cách gia hạn');
    expect(alert).toContain(`• <b>Nội dung:</b>\nNội dung hỗ trợ dòng 1\n${'z'.repeat(600)}`);
    expect(alert).not.toContain(ord.order!.order_code);
    expect(alert).not.toContain('Mã đơn');
  });

  it('sends a photo alert when a customer uploads a ticket attachment and skips it for admin uploads', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'custP', username: 'buyer_p', name: 'Buyer P' });
    await ctx.seedUser({ id: 'admP', username: 'admin_p', role: 'admin' });

    const created = await createCustomerTicket(ctx.env, {
      userId: 'custP',
      category: 'general_support',
      subject: 'Gửi ảnh kiểm tra',
      description: 'Mình gửi ảnh chụp lỗi ở tin tiếp theo.',
    });
    expect(created.ok).toBe(true);

    const captured: Array<{ msg: string; context?: Record<string, unknown> }> = [];
    setAlertTransport(async (msg, context) => {
      captured.push({ msg, context });
    });

    try {
      const custUpload = await uploadTicketAttachment(ctx.env, {
        ticketId: created.ticket!.id,
        userId: 'custP',
        userRole: 'customer',
        fileName: 'loi màn hình.png',
        contentType: 'image/png',
        bytes: new Uint8Array([137, 80, 78, 71]),
      });
      expect(custUpload.ok).toBe(true);
      expect(captured).toHaveLength(1);
      expect(captured[0].msg).toContain('🖼️ <b>ẢNH ĐÍNH KÈM TICKET</b>');
      expect(captured[0].msg).toContain(`<code>${created.ticket!.ticket_code}</code>`);
      expect(captured[0].msg).toContain('• <b>Khách hàng:</b> Buyer P (buyer_p)');
      expect(captured[0].msg).toContain('• <b>Tiêu đề:</b> Gửi ảnh kiểm tra');
      expect(captured[0].msg).toContain('• <b>Tệp:</b> <code>loi_m_n_h_nh.png</code>');
      expect(captured[0].context?.attachment).toEqual({
        fileName: 'loi_m_n_h_nh.png',
        contentType: 'image/png',
        sizeBytes: 4,
      });

      captured.length = 0;
      const adminUpload = await uploadTicketAttachment(ctx.env, {
        ticketId: created.ticket!.id,
        userId: 'admP',
        userRole: 'admin',
        fileName: 'reply.png',
        contentType: 'image/png',
        bytes: new Uint8Array([137, 80, 78, 71]),
      });
      expect(adminUpload.ok).toBe(true);
      expect(captured).toHaveLength(0);
    } finally {
      setAlertTransport(null);
    }
  });
});
