import { createHash, createHmac } from 'node:crypto';
import type { HubPayment, HubProfile } from '../../workers/lib/hub.ts';
import type { PaymentEvent } from '../../workers/routes/hub.ts';

export const HUB_URL = 'https://hub.test/id';
export const HUB_SECRET = 'hub-secret-for-tests-with-32-characters';

const CALLBACK = 'http://localhost:8787/api/auth/callback/hub';
const BANK = { accountNumber: '0123452867', accountName: 'TIEM DIGITAL' };
const QUARTER_MS = 15 * 60 * 1000;

/** Trung tâm giả, trả lời đúng như `apps/hub` của repo TiemDigitalFlow; dùng `fetch` của nó thay cho `globalThis.fetch`. */
export class FakeHub {
  readonly profiles = new Map<string, HubProfile>();
  readonly payments = new Map<string, HubPayment & { userId: string; price: number }>();
  /** Các lượt gọi tới API, ví dụ `GET /api/users/u1`. */
  readonly calls: string[] = [];
  down = false;
  /** Mã lỗi trả về khi xin số tiền. */
  refusal: { status: number; error: string } | null = null;
  private readonly codes = new Map<string, { userId: string; challenge: string }>();

  addUser(id: string, patch: Partial<HubProfile> = {}): HubProfile {
    const profile: HubProfile = {
      sub: id,
      preferred_username: id,
      role: 'user',
      status: 'active',
      auth_version: 1,
      ...patch,
    };
    this.profiles.set(id, profile);
    return profile;
  }

  /** Người dùng `userId` đăng nhập ở trang `signInUrl`; trả về địa chỉ mà trung tâm đưa họ quay lại. */
  signIn(signInUrl: string, userId: string): URL {
    const url = new URL(signInUrl);
    const query = url.pathname.endsWith('/register')
      ? new URL(url.searchParams.get('next')!, url).searchParams
      : url.searchParams;
    const code = `code_${this.codes.size}`;
    this.codes.set(code, { userId, challenge: query.get('code_challenge')! });
    const back = new URLSearchParams({ code, state: query.get('state')!, iss: HUB_URL });
    return new URL(`${query.get('redirect_uri')}?${back}`);
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/id/, '');
    if (url.origin !== new URL(HUB_URL).origin) return new Response(null, { status: 500 });
    this.calls.push(`${request.method} ${path}`);
    if (this.down) throw new TypeError('hub is down');
    if (path === '/oauth/userinfo') {
      return Response.json(this.profiles.get(request.headers.get('Authorization')!.replace('Bearer token_', '')));
    }
    if (request.headers.get('Authorization') !== `Basic ${btoa(`shop:${HUB_SECRET}`)}`) {
      return Response.json({ error: 'invalid_client' }, { status: 401 });
    }
    if (path === '/oauth/token') return this.redeem(new URLSearchParams(await request.text()));

    const [, , kind, id = '', action] = path.split('/');
    if (kind === 'users') {
      const profile = this.profiles.get(decodeURIComponent(id));
      return profile ? Response.json(profile) : Response.json({ error: 'not_found' }, { status: 404 });
    }
    if (!id) return this.reserve((await request.json()) as { ref: string; userId: string; price: number });
    const payment = this.payments.get(id);
    if (!payment) return Response.json({ error: 'not_found' }, { status: 404 });
    if (action === 'cancel' && payment.status === 'pending') payment.status = 'cancelled';
    return Response.json(payment);
  };

  private redeem(form: URLSearchParams): Response {
    const code = this.codes.get(form.get('code')!);
    this.codes.delete(form.get('code')!);
    const challenge = createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
    if (!code || code.challenge !== challenge || form.get('redirect_uri') !== CALLBACK) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return Response.json({ access_token: `token_${code.userId}`, token_type: 'Bearer', expires_in: 300 });
  }

  private reserve(input: { ref: string; userId: string; price: number }): Response {
    if (this.refusal) return Response.json({ error: this.refusal.error }, { status: this.refusal.status });
    const payment = {
      ...input,
      // Mỗi phiếu một số tiền riêng, như trung tâm thật.
      amount: input.price - 11 - this.payments.size,
      status: 'pending' as const,
      expiresAt: Date.now() + QUARTER_MS,
      bank: BANK,
    };
    this.payments.set(input.ref, payment);
    return Response.json(payment);
  }
}

/** Ký một tin báo tiền như trung tâm. */
export function signEvent(
  event: PaymentEvent | Record<string, unknown>,
  secret = HUB_SECRET,
  seconds = Math.floor(Date.now() / 1000),
): RequestInit {
  const body = JSON.stringify(event);
  const signature = createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex');
  return {
    method: 'POST',
    body,
    headers: { 'X-Hub-Timestamp': String(seconds), 'X-Hub-Signature': `sha256=${signature}` },
  };
}
