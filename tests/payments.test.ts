import { describe, expect, it } from 'vitest';
import { createTestContext } from './helpers/testEnv.ts';
import { createPaymentIntent, processIncomingBankEmail } from '../workers/services/payments.ts';
import { getWalletBalance } from '../workers/services/wallet.ts';

describe('Nam A Bank Unique Amount & Gmail Inbox Matching', () => {
  it('allocates unique discounted amounts shared across orders and wallet topups beyond 99 slots', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', email: 'u1@test.com', username: 'u1' });
    const now = Date.now();
    const seen = new Set<number>();

    for (let i = 0; i < 105; i += 1) {
      const intent = await createPaymentIntent(ctx.env.DB, {
        kind: i % 2 === 0 ? 'wallet_topup' : 'order',
        userId: 'u1',
        originalVnd: 100_000,
        nowMs: now,
      });
      expect(seen.has(intent.payable_vnd)).toBe(false);
      seen.add(intent.payable_vnd);
      if (i < 99) {
        expect(intent.discount_vnd).toBeGreaterThanOrEqual(1);
        expect(intent.discount_vnd).toBeLessThanOrEqual(99);
      } else {
        expect(intent.discount_vnd).toBeGreaterThanOrEqual(100);
        expect(intent.discount_vnd).toBeLessThan(500);
      }
    }
  });

  it('credits full topup amount (payable + promo offset) and ignores duplicate email reads', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', email: 'u1@test.com', username: 'u1' });
    const now = Date.now();
    const intent = await createPaymentIntent(ctx.env.DB, {
      kind: 'wallet_topup',
      userId: 'u1',
      originalVnd: 100_000,
      nowMs: now,
    });

    const email = {
      source: 'gmail_namabank' as const,
      externalMessageId: 'msg_001',
      senderAddress: 'ebanking@namabank.com.vn',
      authHeaderVerified: true,
      accountNumberMasked: '****0000',
      accountName: 'CHU TAI KHOAN SHOP',
      amountVnd: intent.payable_vnd,
      bankTimestampMs: now - 60_000, // Kiểm tra dung sai 2 phút trước khi tạo phiếu
      subject: 'Biến động số dư',
      rawExcerpt: `TK +${intent.payable_vnd}`,
    };

    const first = await processIncomingBankEmail(ctx.env, email, { nowMs: now + 1000 });
    const second = await processIncomingBankEmail(ctx.env, email, { nowMs: now + 2000 });

    expect(first.status).toBe('matched_topup');
    expect(second.status).toBe('duplicate');
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(100_000);
  });

  it('rejects spoofed bank emails, logs critical audit event, and alerts Telegram', async () => {
    const ctx = createTestContext();
    const now = Date.now();
    const res = await processIncomingBankEmail(
      ctx.env,
      {
        source: 'gmail_namabank',
        externalMessageId: 'msg_spoof',
        senderAddress: 'attacker@evil-domain.com',
        authHeaderVerified: false,
        accountNumberMasked: '****0000',
        accountName: 'FAKE',
        amountVnd: 500_000,
        bankTimestampMs: now,
        subject: 'Fake Bank Alert',
        rawExcerpt: '+500000',
      },
      { nowMs: now },
    );

    expect(res.status).toBe('spoof_rejected');
    expect(ctx.alerts.some((a) => a.includes('SECURITY'))).toBe(true);
    const audit = await ctx.env.DB.prepare(
      `SELECT severity, action FROM audit_logs WHERE action = 'bank_email_spoof_rejected'`,
    ).first<{ severity: string; action: string }>();
    expect(audit?.severity).toBe('critical');
  });

  it('creates payment_issue ticket and does NOT auto-credit or auto-deliver for late transfer (20m past expiry)', async () => {
    const ctx = createTestContext();
    await ctx.seedUser({ id: 'u1', email: 'u1@test.com', username: 'u1' });
    const now = Date.now();
    const intent = await createPaymentIntent(ctx.env.DB, {
      kind: 'wallet_topup',
      userId: 'u1',
      originalVnd: 200_000,
      nowMs: now,
    });

    const lateTime = intent.expires_at + 20 * 60 * 1000;
    const res = await processIncomingBankEmail(
      ctx.env,
      {
        source: 'gmail_namabank',
        externalMessageId: 'msg_late_20m',
        senderAddress: 'notice@namabank.com.vn',
        authHeaderVerified: true,
        accountNumberMasked: '****0000',
        accountName: 'CHU TAI KHOAN SHOP',
        amountVnd: intent.payable_vnd,
        bankTimestampMs: lateTime,
        subject: 'Biến động số dư',
        rawExcerpt: `+${intent.payable_vnd}`,
      },
      { nowMs: lateTime },
    );

    expect(res.status).toBe('late_ticketed');
    expect(res.ticketId).toBeTruthy();
    expect(await getWalletBalance(ctx.env.DB, 'u1')).toBe(0);

    const ticket = await ctx.env.DB.prepare('SELECT category, status FROM tickets WHERE id = ?1')
      .bind(res.ticketId!)
      .first<{ category: string; status: string }>();
    expect(ticket?.category).toBe('payment_issue');
    expect(ticket?.status).toBe('open');
  });
});
