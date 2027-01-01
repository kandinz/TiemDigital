import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { AppEnv } from '../types.ts';
import { requireAuth, SESSION_COOKIE } from '../lib/auth.ts';
import { hubLogoutUrl, hubSignInUrl, isHubReady, redeemSignIn } from '../lib/hub.ts';
import { createSession, deleteSession, saveHubProfile, SESSION_TTL_MS } from '../services/users.ts';
import { getWalletBalance } from '../services/wallet.ts';

/** Nơi trung tâm đưa người dùng về sau khi đăng nhập; trung tâm chỉ chấp nhận đúng địa chỉ này. */
const CALLBACK_PATH = '/api/auth/callback/hub';
/** Giữ mã của lượt đăng nhập đang làm dở ở trung tâm. */
const SIGN_IN_COOKIE = 'td_shop_sign_in';
const SIGN_IN_COOKIE_PATH = '/api/auth';
const SIGN_IN_TTL_SECONDS = 30 * 60;

/** Vì sao chưa đăng nhập được: quá lâu hoặc mở nhiều tab, tài khoản bị khóa, trung tâm không trả lời. */
type SignInError = 'expired' | 'banned' | 'unavailable';

export const authRoutes = new Hono<AppEnv>();

const randomToken = () => randomBytes(32).toString('base64url');

/** Thuộc tính chung của các cookie; chỉ bỏ Secure khi chạy thử bằng http trên máy. */
const cookieOptions = (c: Context<AppEnv>) => ({
  httpOnly: true,
  sameSite: 'Lax' as const,
  secure: c.env.APP_ORIGIN.startsWith('https:'),
});

const backToSignIn = (c: Context<AppEnv>, error: SignInError) => c.redirect(`/auth?error=${error}`);

for (const mode of ['login', 'register'] as const) {
  /** Chuyển sang trung tâm; mã trong cookie buộc lượt quay về phải từ đúng trình duyệt này. */
  authRoutes.get(`/auth/${mode}`, (c) => {
    if (!isHubReady(c.env)) {
      return backToSignIn(c, 'unavailable');
    }
    const state = randomToken();
    const verifier = randomToken();
    setCookie(c, SIGN_IN_COOKIE, `${state}.${verifier}`, {
      ...cookieOptions(c),
      path: SIGN_IN_COOKIE_PATH,
      maxAge: SIGN_IN_TTL_SECONDS,
    });
    c.header('Cache-Control', 'no-store');
    return c.redirect(hubSignInUrl(c.env, { mode, redirectUri: c.env.APP_ORIGIN + CALLBACK_PATH, state, verifier }));
  });
}

/** Trung tâm đưa người dùng về đây sau khi đăng nhập: đổi mã lấy hồ sơ rồi mở phiên. */
authRoutes.get('/auth/callback/hub', async (c) => {
  const [state, verifier] = getCookie(c, SIGN_IN_COOKIE)?.split('.') ?? [];
  const code = c.req.query('code');
  deleteCookie(c, SIGN_IN_COOKIE, { ...cookieOptions(c), path: SIGN_IN_COOKIE_PATH });
  c.header('Cache-Control', 'no-store');
  if (!state || !verifier || c.req.query('state') !== state) {
    return backToSignIn(c, 'expired');
  }
  if (!code) {
    return backToSignIn(c, 'unavailable');
  }

  const redirectUri = c.env.APP_ORIGIN + CALLBACK_PATH;
  const profile = await redeemSignIn(c.env, { code, verifier, redirectUri }).catch((error: unknown) => {
    console.error('Cannot sign in through the hub', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  if (!profile) {
    return backToSignIn(c, 'unavailable');
  }

  const nowMs = Date.now();
  await saveHubProfile(c.env.DB, profile, nowMs);
  if (profile.status === 'banned') {
    return backToSignIn(c, 'banned');
  }
  const token = randomToken();
  await createSession(c.env.DB, token, profile.sub, nowMs);
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions(c), path: '/', maxAge: SESSION_TTL_MS / 1000 });
  return c.redirect('/');
});

/** Bỏ phiên ở web này; trang đi tiếp tới `next` để đăng xuất cả ở trung tâm. */
authRoutes.post('/auth/sign-out', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await deleteSession(c.env.DB, token);
  }
  deleteCookie(c, SESSION_COOKIE, { ...cookieOptions(c), path: '/' });
  return c.json({ next: isHubReady(c.env) ? hubLogoutUrl(c.env) : '/' });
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
  const telegramChatId =
    parsed.data.telegramChatId === undefined
      ? user.telegramChatId
      : parsed.data.telegramChatId?.trim() || null;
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
