import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, LedgerEntryType } from '../types.ts';
import { requireAuth } from '../lib/auth.ts';
import { getSetting } from '../lib/settings.ts';
import { createPaymentIntent } from '../services/payments.ts';
import { getWalletBalance, listWalletLedger } from '../services/wallet.ts';

export const walletRoutes = new Hono<AppEnv>();

walletRoutes.use('*', requireAuth);

walletRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const [balanceVnd, minTopupVnd, maxTopupVnd] = await Promise.all([
    getWalletBalance(c.env.DB, user.id),
    getSetting<number>(c.env.DB, 'wallet.min_topup_vnd', 10_000),
    getSetting<number>(c.env.DB, 'wallet.max_topup_vnd', 5_000_000),
  ]);
  return c.json({
    balanceVnd,
    minTopupVnd,
    maxTopupVnd,
    policyNote: 'Số dư chỉ dùng mua hàng tại Tiệm Digital, không rút tiền mặt hoặc chuyển cho người khác.',
  });
});

walletRoutes.get('/ledger', async (c) => {
  const user = c.get('user')!;
  const typeParam = c.req.query('type');
  const limitParam = Number(c.req.query('limit') ?? '50');
  const offsetParam = Number(c.req.query('offset') ?? '0');

  const allowedTypes = new Set<LedgerEntryType>([
    'topup',
    'topup_promo',
    'order_debit',
    'admin_credit',
    'admin_debit',
  ]);
  const entryType =
    typeParam && allowedTypes.has(typeParam as LedgerEntryType)
      ? (typeParam as LedgerEntryType)
      : undefined;

  const entries = await listWalletLedger(c.env.DB, user.id, {
    entryType,
    limit: Number.isFinite(limitParam) ? limitParam : 50,
    offset: Number.isFinite(offsetParam) ? offsetParam : 0,
  });

  return c.json({
    entries: entries.map((row) => ({
      id: row.id,
      entryType: row.entry_type,
      amountVnd: row.amount_vnd,
      balanceAfterVnd: row.balance_after_vnd,
      referenceType: row.reference_type,
      referenceId: row.reference_id,
      note: row.note,
      createdAt: row.created_at,
    })),
  });
});

const topupSchema = z.object({
  amountVnd: z.number().int().positive(),
});

walletRoutes.post('/topup', async (c) => {
  const user = c.get('user')!;
  const raw = await c.req.json();
  const parsed = topupSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid topup amount' }, 400);
  }
  try {
    const intent = await createPaymentIntent(c.env.DB, {
      kind: 'wallet_topup',
      userId: user.id,
      originalVnd: parsed.data.amountVnd,
    });
    return c.json(
      {
        paymentIntent: {
          id: intent.id,
          kind: intent.kind,
          status: intent.status,
          originalVnd: intent.original_vnd,
          discountVnd: intent.discount_vnd,
          payableVnd: intent.payable_vnd,
          bankCode: intent.bank_code,
          accountNumber: intent.account_number,
          accountName: intent.account_name,
          qrUrl: intent.qr_url,
          expiresAt: intent.expires_at,
        },
      },
      201,
    );
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unable to create topup intent' }, 400);
  }
});
