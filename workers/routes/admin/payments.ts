import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import {
  getNamABankPublicConfig,
  getNamABankSecretConfig,
  getSetting,
  setEncryptedSetting,
  setSetting,
} from '../../lib/settings.ts';
import { getPaymentMailProvider } from '../../payments/provider.ts';
import { recordAuditLog } from '../../services/audit.ts';
import { fulfillOrder } from '../../services/orders.ts';
import { processIncomingBankEmail } from '../../services/payments.ts';
import { creditWalletAtomic } from '../../services/wallet.ts';

export const adminPaymentRoutes = new Hono<AppEnv>();

adminPaymentRoutes.get('/config', async (c) => {
  const [publicConfig, secretConfig, sepayFallbackEnabled] = await Promise.all([
    getNamABankPublicConfig(c.env.DB),
    getNamABankSecretConfig(c.env.DB, c.env.DELIVERY_KEY).catch(() => null),
    getSetting<boolean>(c.env.DB, 'payment.sepay_fallback_enabled', false),
  ]);
  const provider = getPaymentMailProvider();

  return c.json({
    publicConfig,
    gmailConfigured: Boolean(secretConfig?.gmailAddress),
    gmailAddress: secretConfig?.gmailAddress ?? '',
    imapHost: secretConfig?.imapHost ?? 'imap.gmail.com',
    imapPort: secretConfig?.imapPort ?? 993,
    sepayFallbackEnabled,
    mailProviderLoaded: Boolean(provider),
    mailProviderId: provider?.id ?? null,
  });
});

const saveConfigSchema = z.object({
  bankCode: z.string().min(3).max(20).default('970428'),
  bankName: z.string().min(2).max(80).default('Nam A Bank'),
  accountNumber: z.string().min(4).max(30),
  accountName: z.string().min(2).max(120),
  expectedSenderDomains: z.array(z.string().min(3)).min(1),
  lastFourDigits: z.string().length(4),
  sepayFallbackEnabled: z.boolean().default(false),
  gmailAddress: z.string().email().optional().or(z.literal('')),
  appPassword: z.string().optional(),
  imapHost: z.string().default('imap.gmail.com'),
  imapPort: z.number().int().min(1).max(65535).default(993),
});

adminPaymentRoutes.put('/config', async (c) => {
  const admin = c.get('user')!;
  const raw = await c.req.json();
  const parsed = saveConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payment configuration', issues: parsed.error.issues }, 400);
  }
  const d = parsed.data;
  const nowMs = Date.now();

  await setSetting(
    c.env.DB,
    'payment.namabank_public',
    {
      bankCode: d.bankCode,
      bankName: d.bankName,
      accountNumber: d.accountNumber.trim(),
      accountName: d.accountName.trim().toUpperCase(),
      expectedSenderDomains: d.expectedSenderDomains,
      lastFourDigits: d.lastFourDigits,
    },
    admin.id,
    nowMs,
  );
  await setSetting(c.env.DB, 'payment.sepay_fallback_enabled', d.sepayFallbackEnabled, admin.id, nowMs);

  if (d.gmailAddress && d.appPassword) {
    await setEncryptedSetting(
      c.env.DB,
      'payment.namabank_gmail_secret',
      {
        gmailAddress: d.gmailAddress.trim(),
        appPassword: d.appPassword.trim(),
        imapHost: d.imapHost.trim(),
        imapPort: d.imapPort,
      },
      c.env.DELIVERY_KEY,
      admin.id,
      nowMs,
    );
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'payment_config_updated',
    entityType: 'system_settings',
    entityId: 'payment.namabank_public',
    metadata: { lastFourDigits: d.lastFourDigits, sepayFallbackEnabled: d.sepayFallbackEnabled },
    nowMs,
  });

  return c.json({ ok: true });
});

const testGmailSchema = z.object({
  gmailAddress: z.string().email().optional(),
  appPassword: z.string().min(1).optional(),
  imapHost: z.string().min(1).optional(),
  imapPort: z.number().int().min(1).max(65535).optional(),
});

adminPaymentRoutes.post('/test-gmail', async (c) => {
  const provider = getPaymentMailProvider();
  if (!provider) {
    return c.json({ ok: false, detail: 'Mail provider not registered.' }, 501);
  }
  const raw = await c.req.json().catch(() => ({}));
  const parsed = testGmailSchema.safeParse(raw);
  const saved = await getNamABankSecretConfig(c.env.DB, c.env.DELIVERY_KEY).catch(() => null);
  const candidate =
    parsed.success && parsed.data.gmailAddress && parsed.data.appPassword
      ? {
          gmailAddress: parsed.data.gmailAddress.trim(),
          appPassword: parsed.data.appPassword.trim(),
          imapHost: parsed.data.imapHost?.trim() || 'imap.gmail.com',
          imapPort: parsed.data.imapPort ?? 993,
        }
      : saved;

  if (!candidate) {
    return c.json({ ok: false, detail: 'Chưa nhập hoặc lưu Gmail và mật khẩu ứng dụng.' }, 400);
  }
  const result = await provider.testConnection(candidate);
  return c.json(result);
});

adminPaymentRoutes.post('/poll-now', async (c) => {
  const provider = getPaymentMailProvider();
  if (!provider) {
    return c.json({ ok: false, error: 'Mail provider not registered' }, 501);
  }
  const [publicConfig, secretConfig] = await Promise.all([
    getNamABankPublicConfig(c.env.DB),
    getNamABankSecretConfig(c.env.DB, c.env.DELIVERY_KEY).catch(() => null),
  ]);
  if (!secretConfig) {
    return c.json({ ok: false, error: 'Chưa cấu hình Gmail và mật khẩu ứng dụng.' }, 400);
  }
  const messages = await provider.fetchRecentMessages(publicConfig, secretConfig);
  const results = [];
  for (const msg of messages) {
    const res = await processIncomingBankEmail(c.env, msg, {
      onOrderPaid: async (orderId) => {
        await fulfillOrder(c.env, orderId);
      },
    });
    results.push({ id: msg.externalMessageId, amountVnd: msg.amountVnd, status: res.status });
  }
  return c.json({ ok: true, fetched: messages.length, results });
});

adminPaymentRoutes.get('/inbox', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT * FROM bank_inbox ORDER BY received_at DESC LIMIT 100`,
  ).all();
  return c.json({
    events: rows.results.map((r) => ({
      id: r.id,
      source: r.source,
      externalMessageId: r.external_message_id,
      senderAddress: r.sender_address,
      authHeaderVerified: r.auth_header_verified === 1,
      accountNumberMasked: r.account_number_masked,
      accountName: r.account_name,
      amountVnd: r.amount_vnd,
      bankTimestampMs: r.bank_timestamp_ms,
      subject: r.subject,
      rawExcerpt: r.raw_excerpt,
      matchStatus: r.match_status,
      matchedIntentId: r.matched_intent_id,
      assignedBy: r.assigned_by,
      assignedNote: r.assigned_note,
      receivedAt: r.received_at,
    })),
  });
});

const assignInboxSchema = z.object({
  targetKind: z.enum(['order', 'wallet']),
  targetId: z.string().min(1),
  note: z.string().min(2).max(500),
});

adminPaymentRoutes.post('/inbox/:id/assign', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = assignInboxSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid assign request' }, 400);
  }
  const inbox = await c.env.DB.prepare('SELECT * FROM bank_inbox WHERE id = ?1')
    .bind(id)
    .first<{ id: string; amount_vnd: number; match_status: string }>();
  if (!inbox) {
    return c.json({ error: 'Bank inbox event not found' }, 404);
  }
  if (inbox.match_status !== 'unmatched' && inbox.match_status !== 'late_matched_ticket') {
    return c.json({ error: `Cannot assign event in status ${inbox.match_status}` }, 409);
  }

  const nowMs = Date.now();
  await c.env.DB.prepare(
    `UPDATE bank_inbox
     SET match_status = 'manually_assigned', assigned_by = ?1, assigned_note = ?2
     WHERE id = ?3`,
  )
    .bind(admin.id, parsed.data.note.trim(), id)
    .run();

  if (parsed.data.targetKind === 'wallet') {
    await creditWalletAtomic(c.env.DB, {
      userId: parsed.data.targetId,
      amountVnd: inbox.amount_vnd,
      entryType: 'admin_credit',
      referenceType: 'bank_inbox',
      referenceId: id,
      idempotencyKey: `inbox_assign_${id}`,
      note: `Manual bank inbox assignment: ${parsed.data.note.trim()}`,
      createdBy: admin.id,
      nowMs,
    });
  } else {
    await c.env.DB.prepare(
      `UPDATE orders
       SET payment_status = 'paid',
           status = CASE WHEN status = 'pending_payment' THEN 'preparing' ELSE status END,
           paid_at = COALESCE(paid_at, ?1),
           updated_at = ?1
       WHERE id = ?2`,
    )
      .bind(nowMs, parsed.data.targetId)
      .run();
    await fulfillOrder(c.env, parsed.data.targetId, nowMs);
  }

  await recordAuditLog(c.env.DB, {
    actorId: admin.id,
    actorRole: 'admin',
    action: 'bank_inbox_assigned',
    entityType: 'bank_inbox',
    entityId: id,
    metadata: parsed.data,
    nowMs,
  });

  return c.json({ ok: true });
});
