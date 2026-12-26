import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types.ts';
import { requireAuth } from '../lib/auth.ts';
import { createId } from '../lib/ids.ts';
import {
  createCustomerTicket,
  getTicketAttachment,
  uploadTicketAttachment,
  type TicketRow,
} from '../services/tickets.ts';

export const ticketRoutes = new Hono<AppEnv>();

ticketRoutes.use('*', requireAuth);

const createTicketSchema = z.object({
  category: z.enum(['warranty_claim', 'general_support']),
  subject: z.string().min(3).max(160),
  description: z.string().min(5).max(3000),
  reasonCode: z.string().max(80).optional(),
  orderId: z.string().optional(),
  deliveredItemId: z.string().optional(),
});

ticketRoutes.post('/', async (c) => {
  const user = c.get('user')!;
  const raw = await c.req.json();
  const parsed = createTicketSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid ticket payload', issues: parsed.error.issues }, 400);
  }

  const result = await createCustomerTicket(c.env, {
    userId: user.id,
    ...parsed.data,
  });
  if (!result.ok || !result.ticket) {
    return c.json({ error: result.error ?? 'Could not create ticket' }, result.statusCode ?? 400);
  }
  return c.json({ ticket: mapTicketSummary(result.ticket) }, 201);
});

ticketRoutes.get('/', async (c) => {
  const user = c.get('user')!;
  const rows = await c.env.DB.prepare(
    `SELECT * FROM tickets WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 100`,
  )
    .bind(user.id)
    .all<TicketRow>();
  return c.json({ tickets: rows.results.map(mapTicketSummary) });
});

ticketRoutes.get('/:id', async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  const ticket = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ?1')
    .bind(id)
    .first<TicketRow>();
  if (!ticket) {
    return c.json({ error: 'Ticket not found' }, 404);
  }
  if (ticket.user_id !== user.id && user.role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const [messagesRes, attachmentsRes] = await Promise.all([
    c.env.DB.prepare(
      'SELECT id, author_role, body, created_at FROM ticket_messages WHERE ticket_id = ?1 ORDER BY created_at ASC',
    )
      .bind(id)
      .all(),
    c.env.DB.prepare(
      'SELECT id, file_name, content_type, size_bytes, created_at FROM ticket_attachments WHERE ticket_id = ?1 ORDER BY created_at ASC',
    )
      .bind(id)
      .all(),
  ]);

  return c.json({
    ticket: mapTicketSummary(ticket),
    messages: messagesRes.results.map((m) => ({
      id: m.id,
      authorRole: m.author_role,
      body: m.body,
      createdAt: m.created_at,
    })),
    attachments: attachmentsRes.results.map((a) => ({
      id: a.id,
      fileName: a.file_name,
      contentType: a.content_type,
      sizeBytes: a.size_bytes,
      createdAt: a.created_at,
      url: `/api/tickets/${id}/attachments/${String(a.id)}`,
    })),
  });
});

const messageSchema = z.object({
  body: z.string().min(1).max(3000),
});

ticketRoutes.post('/:id/messages', async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  const ticket = await c.env.DB.prepare('SELECT * FROM tickets WHERE id = ?1')
    .bind(id)
    .first<TicketRow>();
  if (!ticket) {
    return c.json({ error: 'Ticket not found' }, 404);
  }
  if (ticket.user_id !== user.id && user.role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const raw = await c.req.json();
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Message body is required' }, 400);
  }
  const nowMs = Date.now();
  const msgId = createId('msg');
  await c.env.DB.prepare(
    `INSERT INTO ticket_messages (id, ticket_id, author_id, author_role, body, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
  )
    .bind(msgId, id, user.id, user.role === 'admin' ? 'admin' : 'customer', parsed.data.body.trim(), nowMs)
    .run();
  await c.env.DB.prepare('UPDATE tickets SET updated_at = ?1 WHERE id = ?2').bind(nowMs, id).run();

  return c.json({ message: { id: msgId, authorRole: user.role, body: parsed.data.body.trim(), createdAt: nowMs } }, 201);
});

ticketRoutes.post('/:id/attachments', async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  const formData = await c.req.formData();
  const file = formData.get('file');
  if (!file || typeof file === 'string') {
    return c.json({ error: 'Missing file field' }, 400);
  }
  const uploaded = file as File;
  const bytes = new Uint8Array(await uploaded.arrayBuffer());
  const result = await uploadTicketAttachment(c.env, {
    ticketId: id,
    userId: user.id,
    userRole: user.role,
    fileName: uploaded.name || 'evidence.png',
    contentType: uploaded.type || 'application/octet-stream',
    bytes,
  });
  if (!result.ok) {
    return c.json({ error: result.error ?? 'Upload failed' }, result.statusCode ?? 400);
  }
  return c.json({ attachment: result.attachment }, 201);
});

ticketRoutes.get('/:id/attachments/:attachmentId', async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  const attachmentId = c.req.param('attachmentId');
  const result = await getTicketAttachment(c.env, {
    ticketId: id,
    attachmentId,
    requesterId: user.id,
    requesterRole: user.role,
  });
  if (!result.ok || !result.object) {
    return c.json({ error: result.error ?? 'Not found' }, result.statusCode ?? 404);
  }
  return new Response(result.object.body, {
    status: 200,
    headers: {
      'Content-Type': result.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `inline; filename="${result.fileName ?? 'attachment'}"`,
    },
  });
});

function mapTicketSummary(row: TicketRow) {
  return {
    id: row.id,
    ticketCode: row.ticket_code,
    category: row.category,
    status: row.status,
    priority: row.priority,
    subject: row.subject,
    description: row.description,
    reasonCode: row.reason_code,
    orderId: row.order_id,
    deliveredItemId: row.delivered_item_id,
    resolutionAction: row.resolution_action,
    resolutionNote: row.resolution_note,
    resolutionCreditVnd: row.resolution_credit_vnd,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
