import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../types.ts';
import { resolveTicket, type TicketRow } from '../../services/tickets.ts';

export const adminTicketRoutes = new Hono<AppEnv>();

adminTicketRoutes.get('/', async (c) => {
  const status = c.req.query('status')?.trim();
  const category = c.req.query('category')?.trim();

  const clauses: string[] = [];
  const binds: unknown[] = [];
  if (status) {
    binds.push(status);
    clauses.push(`t.status = ?${binds.length}`);
  }
  if (category) {
    binds.push(category);
    clauses.push(`t.category = ?${binds.length}`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await c.env.DB.prepare(
    `SELECT t.*, u.email AS user_email, u.username AS user_username,
            o.order_code, s.name AS supplier_name
     FROM tickets t
     LEFT JOIN user u ON u.id = t.user_id
     LEFT JOIN orders o ON o.id = t.order_id
     LEFT JOIN suppliers s ON s.id = t.supplier_id
     ${where}
     ORDER BY CASE WHEN t.status IN ('open', 'in_progress') THEN 0 ELSE 1 END,
              CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
              t.created_at DESC
     LIMIT 150`,
  )
    .bind(...binds)
    .all();

  return c.json({
    tickets: res.results.map((r) => ({
      id: r.id,
      ticketCode: r.ticket_code,
      userId: r.user_id,
      userEmail: r.user_email,
      userUsername: r.user_username,
      category: r.category,
      status: r.status,
      priority: r.priority,
      subject: r.subject,
      description: r.description,
      orderId: r.order_id,
      orderCode: r.order_code,
      deliveredItemId: r.delivered_item_id,
      bankInboxId: r.bank_inbox_id,
      supplierId: r.supplier_id,
      supplierName: r.supplier_name,
      resolutionAction: r.resolution_action,
      resolutionNote: r.resolution_note,
      resolutionCreditVnd: r.resolution_credit_vnd,
      supplierClaimStatus: r.supplier_claim_status,
      supplierRecoveredVnd: r.supplier_recovered_vnd,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

adminTicketRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const ticket = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ?1')
    .bind(id)
    .first<TicketRow>();
  if (!ticket) {
    return c.json({ error: 'Ticket not found' }, 404);
  }
  const [messages, attachments, deliveredUnit, bankInbox] = await Promise.all([
    c.env.DB.prepare(
      'SELECT id, author_id, author_role, body, created_at FROM ticket_messages WHERE ticket_id = ?1 ORDER BY created_at ASC',
    )
      .bind(id)
      .all(),
    c.env.DB.prepare(
      'SELECT id, file_name, content_type, size_bytes, created_at FROM ticket_attachments WHERE ticket_id = ?1 ORDER BY created_at ASC',
    )
      .bind(id)
      .all(),
    ticket.delivered_item_id
      ? c.env.DB.prepare('SELECT * FROM delivered_items WHERE id = ?1').bind(ticket.delivered_item_id).first()
      : Promise.resolve(null),
    ticket.bank_inbox_id
      ? c.env.DB.prepare('SELECT * FROM bank_inbox WHERE id = ?1').bind(ticket.bank_inbox_id).first()
      : Promise.resolve(null),
  ]);

  return c.json({
    ticket,
    messages: messages.results,
    attachments: attachments.results.map((a) => ({
      id: a.id,
      fileName: a.file_name,
      contentType: a.content_type,
      sizeBytes: a.size_bytes,
      url: `/api/tickets/${id}/attachments/${String(a.id)}`,
    })),
    deliveredUnit,
    bankInbox,
  });
});

const resolveSchema = z.object({
  action: z.enum([
    'replace_from_stock',
    'replace_manual',
    'manual_fulfill',
    'assign_payment',
    'manual_wallet_credit',
    'reject',
    'note_only',
  ]),
  resolutionNote: z.string().min(2).max(2000),
  replacementPayloads: z.array(z.string().min(1)).optional(),
  creditVnd: z.number().int().positive().optional(),
  assignTarget: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('order'), orderId: z.string().min(1) }),
      z.object({ kind: z.literal('wallet'), userId: z.string().min(1) }),
    ])
    .optional(),
  supplierClaimStatus: z.enum(['none', 'pending', 'recovered', 'rejected']).optional(),
  supplierRecoveredVnd: z.number().int().min(0).optional(),
});

adminTicketRoutes.post('/:id/resolve', async (c) => {
  const admin = c.get('user')!;
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = resolveSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid resolve request', issues: parsed.error.issues }, 400);
  }
  const result = await resolveTicket(c.env, {
    ticketId: id,
    adminId: admin.id,
    ...parsed.data,
  });
  if (!result.ok) {
    return c.json({ error: result.error ?? 'Failed to resolve ticket' }, result.statusCode ?? 400);
  }
  return c.json({
    ok: true,
    ticket: result.ticket,
    replacedItemId: result.replacedItemId,
    creditedVnd: result.creditedVnd,
  });
});

const supplierClaimSchema = z.object({
  supplierClaimStatus: z.enum(['none', 'pending', 'recovered', 'rejected']),
  supplierRecoveredVnd: z.number().int().min(0),
});

adminTicketRoutes.patch('/:id/supplier-claim', async (c) => {
  const id = c.req.param('id');
  const raw = await c.req.json();
  const parsed = supplierClaimSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid supplier claim update' }, 400);
  }
  await c.env.DB.prepare(
    `UPDATE tickets
     SET supplier_claim_status = ?1, supplier_recovered_vnd = ?2, updated_at = ?3
     WHERE id = ?4`,
  )
    .bind(parsed.data.supplierClaimStatus, parsed.data.supplierRecoveredVnd, Date.now(), id)
    .run();
  return c.json({ ok: true });
});
