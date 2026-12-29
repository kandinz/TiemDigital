import { app } from '../../workers/index.ts';
import type { FakeHub } from './fakeHub.ts';
import type { TestContext } from './testEnv.ts';

const ORIGIN = 'http://localhost:8787';

/** Gửi một yêu cầu tới Worker và đợi cả phần việc chạy nền. */
export async function send(ctx: TestContext, path: string, init: RequestInit = {}): Promise<Response> {
  const background: Promise<unknown>[] = [];
  const executionCtx = {
    waitUntil: (work: Promise<unknown>) => void background.push(work),
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
  const response = await app.fetch(new Request(new URL(path, ORIGIN), init), ctx.env, executionCtx);
  await Promise.all(background);
  return response;
}

/** Một trình duyệt giữ cookie giữa các yêu cầu và không tự đi theo chuyển hướng. */
export class Browser {
  readonly cookies = new Map<string, string>();
  private readonly ctx: TestContext;

  constructor(ctx: TestContext) {
    this.ctx = ctx;
  }

  async send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Cookie', [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    const response = await send(this.ctx, path, { ...init, headers });
    for (const cookie of (response.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()) {
      const [pair, ...attributes] = cookie.split('; ');
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      if (attributes.includes('Max-Age=0')) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(separator + 1));
    }
    return response;
  }

  sendJson(method: string, path: string, body: unknown): Promise<Response> {
    return this.send(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  /** Đăng nhập qua trung tâm; trả về nơi web này đưa người dùng tới. */
  async signIn(hub: FakeHub, userId: string, mode: 'login' | 'register' = 'login'): Promise<string> {
    const started = await this.send(`/api/auth/${mode}`);
    const callback = hub.signIn(started.headers.get('Location')!, userId);
    return (await this.send(callback.href)).headers.get('Location')!;
  }

  async me(): Promise<{ user: { id: string; username: string; role: string } | null; walletBalanceVnd: number }> {
    return (await this.send('/api/me')).json();
  }
}
