import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../types.ts';

/** Tên của web này ở trung tâm tài khoản và thanh toán (`apps/hub` trong repo TiemDigitalFlow). */
const CLIENT_ID = 'shop';
const REQUEST_TIMEOUT_MS = 10_000;
/** Tin báo tiền ký lâu hơn mức này thì không nhận, để không ai gửi lại được tin cũ. */
const MAX_EVENT_AGE_SECONDS = 5 * 60;

/** Các trang của trung tâm mà web này dẫn tới. */
export const HUB_PAGES = { account: '/account', users: '/admin/users', payments: '/admin', bank: '/admin/bank' } as const;

/** Hồ sơ dùng chung của một người dùng; `sub` cũng là id người dùng ở web này. */
export interface HubProfile {
  sub: string;
  preferred_username: string;
  role: 'user' | 'admin';
  status: 'active' | 'banned';
  /** Tăng mỗi khi đổi mật khẩu hoặc khóa tài khoản. */
  auth_version: number;
}

/** Số tiền trung tâm giữ riêng cho một phiếu thanh toán. */
export interface HubPayment {
  ref: string;
  amount: number;
  status: 'pending' | 'paid' | 'cancelled' | 'expired';
  expiresAt: number;
  bank: { accountNumber: string; accountName: string } | null;
}

/** Trung tâm từ chối hoặc không trả lời được; `code` là mã lỗi của trung tâm. */
export class HubRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Hub answered ${status}: ${code}`);
    this.name = 'HubRequestError';
    this.status = status;
    this.code = code;
  }
}

/** Kiểm tra web đã được cài địa chỉ và khóa kết nối tới trung tâm hay chưa. */
export function isHubReady(env: Env): boolean {
  return Boolean(env.HUB_URL && env.HUB_SECRET);
}

export function hubPageUrl(env: Env, page: keyof typeof HUB_PAGES): string {
  return env.HUB_URL + HUB_PAGES[page];
}

/** Đăng xuất khỏi trung tâm rồi quay về web này, nếu không thì bấm Đăng nhập sẽ vào lại ngay tài khoản cũ. */
export function hubLogoutUrl(env: Env): string {
  return `${env.HUB_URL}/logout?client_id=${CLIENT_ID}`;
}

/** Trang đăng nhập hoặc đăng ký của trung tâm; xong thì trung tâm đưa người dùng về `redirectUri`. */
export function hubSignInUrl(
  env: Env,
  input: { mode: 'login' | 'register'; redirectUri: string; state: string; verifier: string },
): string {
  const authorize = new URL(`${env.HUB_URL}/oauth/authorize`);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: input.redirectUri,
    state: input.state,
    code_challenge: createHash('sha256').update(input.verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  if (input.mode === 'login') {
    return authorize.href;
  }
  return `${env.HUB_URL}/register?next=${encodeURIComponent(authorize.pathname + authorize.search)}`;
}

/** Gọi trung tâm và đọc JSON; lỗi thì ném `HubRequestError`. */
async function request<T>(env: Env, path: string, init: RequestInit = {}): Promise<T> {
  if (!isHubReady(env)) {
    throw new HubRequestError(503, 'not_connected');
  }
  const headers = new Headers(init.headers);
  if (!headers.has('Authorization')) {
    headers.set('Authorization', `Basic ${btoa(`${CLIENT_ID}:${env.HUB_SECRET}`)}`);
  }
  const response = await fetch(env.HUB_URL + path, {
    ...init,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !body) {
    throw new HubRequestError(response.status, body?.error ?? 'unreadable');
  }
  return body;
}

/** Đổi mã đăng nhập dùng một lần lấy hồ sơ của người vừa đăng nhập. */
export async function redeemSignIn(
  env: Env,
  input: { code: string; verifier: string; redirectUri: string },
): Promise<HubProfile> {
  const { access_token: accessToken } = await request<{ access_token: string }>(env, '/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.verifier,
      redirect_uri: input.redirectUri,
    }),
  });
  return request<HubProfile>(env, '/oauth/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } });
}

export function fetchHubProfile(env: Env, userId: string): Promise<HubProfile> {
  return request<HubProfile>(env, `/api/users/${encodeURIComponent(userId)}`);
}

/** Giữ một số tiền riêng cho phiếu `ref`; số tiền này không trùng với phiếu đang chờ của bất kỳ web nào. */
export function reserveHubPayment(
  env: Env,
  input: { ref: string; userId: string; price: number },
): Promise<HubPayment> {
  return request<HubPayment>(env, '/api/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** Đọc một phiếu ở trung tâm; phiếu đang chờ thì trung tâm cũng tranh thủ xem ngân hàng đã báo tiền chưa. */
export function readHubPayment(env: Env, ref: string): Promise<HubPayment> {
  return request<HubPayment>(env, `/api/payments/${encodeURIComponent(ref)}`);
}

/** Hủy phiếu ở trung tâm; phiếu đã nhận tiền thì vẫn giữ nguyên là đã trả. */
export function cancelHubPayment(env: Env, ref: string): Promise<HubPayment> {
  return request<HubPayment>(env, `/api/payments/${encodeURIComponent(ref)}/cancel`, { method: 'POST' });
}

/** Kiểm tra tin báo tiền có đúng do trung tâm ký và vừa mới ký hay không. */
export function isSignedByHub(env: Env, headers: Headers, body: string, nowMs: number): boolean {
  if (!isHubReady(env)) {
    return false;
  }
  const timestamp = headers.get('X-Hub-Timestamp') ?? '';
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_EVENT_AGE_SECONDS) {
    return false;
  }
  const digest = createHmac('sha256', env.HUB_SECRET!).update(`${timestamp}.${body}`).digest('hex');
  const expected = Buffer.from(`sha256=${digest}`);
  const given = Buffer.from(headers.get('X-Hub-Signature') ?? '');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
