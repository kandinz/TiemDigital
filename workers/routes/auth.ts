import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types.ts';
import { createAuth, requireAuth } from '../lib/auth.ts';
import { getWalletBalance } from '../services/wallet.ts';

export const authRoutes = new Hono<AppEnv>();

authRoutes.all('/auth/*', (c) => {
  const auth = createAuth(c.env);
  return auth.handler(c.req.raw);
});

authRoutes.get('/me', async (c) => {
  const user = c.get('user');
  if (!user) {
    return c.json({ user: null, walletBalanceVnd: 0 });
  }
  const balance = await getWalletBalance(c.env.DB, user.id);
  return c.json({ user, walletBalanceVnd: balance });
});

const profileSchema = z.object({
  name: z.string().min(2).max(100),
  telegramChatId: z.string().max(64).nullable().optional(),
});

authRoutes.patch('/account/profile', requireAuth, async (c) => {
  const user = c.get('user')!;
  const raw = await c.req.json();
  const parsed = profileSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid profile data', issues: parsed.error.issues }, 400);
  }
  const telegramChatId = parsed.data.telegramChatId?.trim() || null;
  await c.env.DB.prepare(
    'UPDATE user SET name = ?1, telegramChatId = ?2, updatedAt = ?3 WHERE id = ?4',
  )
    .bind(parsed.data.name.trim(), telegramChatId, Date.now(), user.id)
    .run();
  return c.json({
    ok: true,
    user: { ...user, name: parsed.data.name.trim(), telegramChatId },
  });
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
});

authRoutes.post('/account/password', requireAuth, async (c) => {
  const raw = await c.req.json();
  const parsed = passwordSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'New password must be at least 8 characters' }, 400);
  }
  const auth = createAuth(c.env);
  try {
    await auth.api.changePassword({
      headers: c.req.raw.headers,
      body: {
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.newPassword,
        revokeOtherSessions: false,
      },
    });
    return c.json({ ok: true });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unable to change password' }, 400);
  }
});

authRoutes.post('/dev/promote-admin', async (c) => {
  if (c.env.ENVIRONMENT !== 'local') {
    return c.json({ error: 'Not available outside local environment' }, 404);
  }
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  const existingAdmin = await c.env.DB.prepare(`SELECT id FROM user WHERE role = 'admin' LIMIT 1`).first();
  if (existingAdmin) {
    return c.json({ error: 'An admin account already exists' }, 409);
  }
  await c.env.DB.prepare(`UPDATE user SET role = 'admin', updatedAt = ?1 WHERE id = ?2`)
    .bind(Date.now(), user.id)
    .run();
  return c.json({ ok: true, role: 'admin' });
});
