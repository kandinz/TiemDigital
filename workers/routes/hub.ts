import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types.ts';
import { fetchHubProfile, HUB_PAGES, hubPageUrl, isHubReady, isSignedByHub } from '../lib/hub.ts';
import { claimAndFulfillPaidOrder } from '../services/orders.ts';
import { settlePayment } from '../services/payments.ts';
import { notifyCustomerWalletCredit } from '../services/telegramBroadcast.ts';
import { saveHubProfile, userExists } from '../services/users.ts';
import { getWalletBalance } from '../services/wallet.ts';

const HUB_EVENT_FULFILL_WAIT_MS = 8_000;

/** Phần nối với trung tâm tài khoản và thanh toán, không cần phiên đăng nhập của web này. */
export const hubRoutes = new Hono<AppEnv>();

const paymentEventSchema = z.object({
  /** Mã mail do Gmail cấp, mỗi khoản tiền một mã. */
  transactionId: z.string().min(1).max(100),
  type: z.enum(['paid', 'assigned']),
  /** Mã phiếu thanh toán; null khi admin gán một khoản không thuộc phiếu nào của người này. */
  ref: z.string().nullable(),
  userId: z.string().min(1),
  amount: z.number().int().positive(),
  paidAt: z.number().int().positive(),
});

export type PaymentEvent = z.infer<typeof paymentEventSchema>;

/** Nhận báo tiền. Trung tâm gửi lại cho tới khi nhận được mã 2xx, nên lỗi tạm thời không làm mất khoản nào. */
hubRoutes.post('/events', async (c) => {
  const body = await c.req.text();
  const nowMs = Date.now();
  if (!isSignedByHub(c.env, c.req.raw.headers, body, nowMs)) {
    return c.json({ error: 'Invalid signature' }, 401);
  }
  const event = paymentEventSchema.safeParse(JSON.parse(body));
  if (!event.success) {
    return c.json({ error: 'Invalid payment event' }, 400);
  }
  // Admin có thể gán tiền cho người chưa từng vào web này.
  if (!(await userExists(c.env.DB, event.data.userId))) {
    await saveHubProfile(c.env.DB, await fetchHubProfile(c.env, event.data.userId), nowMs);
  }
  const settled = await settlePayment(c.env.DB, event.data, nowMs);
  if (settled.creditedWalletVnd > 0) {
    const notifyWalletTask = (async () => {
      const balanceAfterVnd = await getWalletBalance(c.env.DB, event.data.userId);
      await notifyCustomerWalletCredit(c.env, {
        userId: event.data.userId,
        amountVnd: settled.creditedWalletVnd,
        balanceAfterVnd,
        note: settled.creditedNote ?? undefined,
        nowMs,
      });
    })();
    try {
      c.executionCtx.waitUntil(notifyWalletTask);
    } catch {
      void notifyWalletTask;
    }
  }
  if (settled.paidOrderId) {
    const fulfillmentTask = claimAndFulfillPaidOrder(c.env, settled.paidOrderId, nowMs);
    try {
      c.executionCtx.waitUntil(fulfillmentTask);
    } catch {
      void fulfillmentTask;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        fulfillmentTask,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, HUB_EVENT_FULFILL_WAIT_MS);
        }),
      ]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
  return c.json({ ok: true });
});

/** Dẫn tới một trang của trung tâm, để địa chỉ của nó chỉ nằm ở cấu hình của Worker. */
hubRoutes.get('/:page', (c) => {
  const page = c.req.param('page');
  if (!isHubReady(c.env) || !Object.hasOwn(HUB_PAGES, page)) {
    return c.json({ error: 'Page not found' }, 404);
  }
  return c.redirect(hubPageUrl(c.env, page as keyof typeof HUB_PAGES));
});
