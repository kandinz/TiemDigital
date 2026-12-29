import { Hono } from 'hono';
import type { AppEnv } from '../../types.ts';

export const adminUserRoutes = new Hono<AppEnv>();

adminUserRoutes.get('/', async (c) => {
  const query = (c.req.query('q') ?? '').trim().toLowerCase();
  const role = (c.req.query('role') ?? '').trim();
  const status = (c.req.query('status') ?? '').trim();

  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (query) {
    binds.push(`%${query}%`);
    clauses.push(`(LOWER(COALESCE(u.username, '')) LIKE ?${binds.length} OR LOWER(u.name) LIKE ?${binds.length})`);
  }
  if (role === 'admin' || role === 'customer') {
    binds.push(role);
    clauses.push(`u.role = ?${binds.length}`);
  }
  if (status === 'active' || status === 'banned') {
    binds.push(status);
    clauses.push(`u.status = ?${binds.length}`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const [rows, summaryRow] = await Promise.all([
    c.env.DB.prepare(
      `SELECT u.id, u.name, u.username, u.role, u.status, u.telegramChatId, u.createdAt,
              COALESCE(w.balance_vnd, 0) AS balance_vnd,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
              (SELECT COALESCE(SUM(o.total_vnd), 0) FROM orders o WHERE o.user_id = u.id AND o.payment_status = 'paid') AS total_spent_vnd,
              (SELECT COUNT(*) FROM tickets t WHERE t.user_id = u.id AND t.status IN ('open', 'in_progress')) AS open_ticket_count
       FROM user u
       LEFT JOIN wallets w ON w.user_id = u.id
       ${where}
       ORDER BY u.createdAt DESC
       LIMIT 200`,
    )
      .bind(...binds)
      .all(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN u.role = 'admin' THEN 1 ELSE 0 END) AS admins,
              SUM(CASE WHEN u.status = 'banned' THEN 1 ELSE 0 END) AS banned,
              COALESCE((SELECT SUM(balance_vnd) FROM wallets), 0) AS total_wallet_held_vnd
       FROM user u`,
    ).first<{ total: number; admins: number; banned: number; total_wallet_held_vnd: number }>(),
  ]);

  return c.json({
    users: rows.results.map((r) => ({
      id: r.id,
      name: r.name,
      username: r.username,
      role: r.role,
      status: r.status,
      telegramChatId: r.telegramChatId ?? null,
      createdAt: Number(r.createdAt ?? 0),
      balanceVnd: Number(r.balance_vnd ?? 0),
      orderCount: Number(r.order_count ?? 0),
      totalSpentVnd: Number(r.total_spent_vnd ?? 0),
      openTicketCount: Number(r.open_ticket_count ?? 0),
    })),
    summary: {
      total: Number(summaryRow?.total ?? 0),
      admins: Number(summaryRow?.admins ?? 0),
      banned: Number(summaryRow?.banned ?? 0),
      totalWalletHeldVnd: Number(summaryRow?.total_wallet_held_vnd ?? 0),
    },
  });
});
