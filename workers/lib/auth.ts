import type { Env, SessionUser, UserRole } from '../types.ts';
import type { Context, Next } from 'hono';
import type { AppEnv } from '../types.ts';
import { betterAuth } from 'better-auth';
import { username } from 'better-auth/plugins';

/**
 * Khởi tạo Better Auth gắn trực tiếp Cloudflare D1 binding và plugin đăng nhập bằng username/email.
 */
export function createAuth(env: Env) {
  const isProd = env.ENVIRONMENT === 'production';
  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.APP_ORIGIN,
    trustedOrigins: [env.APP_ORIGIN, 'http://localhost:5173', 'http://127.0.0.1:5173'],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          defaultValue: 'customer',
          input: false,
        },
        telegramChatId: {
          type: 'string',
          required: false,
        },
      },
    },
    plugins: [username()],
    advanced: {
      useSecureCookies: isProd,
    },
  });
}

function normalizeUser(raw: Record<string, unknown>): SessionUser {
  const role: UserRole = raw.role === 'admin' ? 'admin' : 'customer';
  return {
    id: String(raw.id),
    name: String(raw.name ?? ''),
    email: String(raw.email ?? ''),
    username: typeof raw.username === 'string' ? raw.username : null,
    displayUsername: typeof raw.displayUsername === 'string' ? raw.displayUsername : null,
    role,
    telegramChatId: typeof raw.telegramChatId === 'string' ? raw.telegramChatId : null,
  };
}

/**
 * Middleware phân giải phiên đăng nhập hiện tại từ cookie cho mọi request API.
 */
export async function attachSession(c: Context<AppEnv>, next: Next): Promise<void> {
  try {
    const auth = createAuth(c.env);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (session?.user) {
      c.set('user', normalizeUser(session.user as unknown as Record<string, unknown>));
      c.set('sessionId', session.session.id);
    } else {
      c.set('user', null);
      c.set('sessionId', null);
    }
  } catch (error) {
    console.warn('Session resolution failed', { error: error instanceof Error ? error.message : String(error) });
    c.set('user', null);
    c.set('sessionId', null);
  }
  await next();
}

/**
 * Middleware bắt buộc người dùng đã đăng nhập.
 */
export async function requireAuth(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  await next();
}

/**
 * Middleware bắt buộc quyền quản trị viên (admin).
 */
export async function requireAdmin(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const user = c.get('user');
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (user.role !== 'admin') {
    return c.json({ error: 'Admin permission required' }, 403);
  }
  await next();
}
