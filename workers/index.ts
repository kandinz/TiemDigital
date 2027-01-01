import { Hono } from 'hono';
import type { AppEnv, Env } from './types.ts';
import { attachSession, requireAdmin } from './lib/auth.ts';
import { handleScheduledCron } from './cron.ts';
import { authRoutes } from './routes/auth.ts';
import { catalogRoutes } from './routes/catalog.ts';
import { walletRoutes } from './routes/wallet.ts';
import { orderRoutes } from './routes/orders.ts';
import { paymentRoutes } from './routes/payments.ts';
import { ticketRoutes } from './routes/tickets.ts';
import { adminDashboardRoutes } from './routes/admin/dashboard.ts';
import { adminCategoryRoutes } from './routes/admin/categories.ts';
import { adminMediaRoutes } from './routes/admin/media.ts';
import { adminProductRoutes } from './routes/admin/products.ts';
import { adminStockRoutes } from './routes/admin/stock.ts';
import { adminOrderRoutes } from './routes/admin/orders.ts';
import { adminTicketRoutes } from './routes/admin/tickets.ts';
import { adminPaymentRoutes } from './routes/admin/payments.ts';
import { adminSupplierRoutes } from './routes/admin/suppliers.ts';
import { adminFinanceRoutes } from './routes/admin/finance.ts';
import { adminUserRoutes } from './routes/admin/users.ts';
import { adminSettingsRoutes } from './routes/admin/settings.ts';
import { hubRoutes } from './routes/hub.ts';
import { telegramRoutes } from './routes/telegram.ts';
import { telegramAccountRoutes } from './routes/telegramAccount.ts';
import { fulfillOrder } from './services/orders.ts';
import { sendStructuredAdminAlert } from './services/notifications.ts';
import { registerBuiltinAdapters } from './suppliers/adapters/builtin.ts';

registerBuiltinAdapters();

export const app = new Hono<AppEnv>();

app.onError((err, c) => {
  const errorMessage = err instanceof Error ? err.message : String(err);
  console.error('Unhandled worker error', {
    path: c.req.path,
    method: c.req.method,
    error: errorMessage,
  });
  if (c.env.ENVIRONMENT !== 'test') {
    const alertTask = sendStructuredAdminAlert(c.env, {
      icon: '🚨',
      title: 'LỖI HỆ THỐNG · HTTP 500',
      fields: [
        { label: 'Yêu cầu', value: `${c.req.method} ${c.req.path}`, code: true },
        { label: 'Chi tiết lỗi', value: errorMessage.slice(0, 300) },
      ],
      action: 'Kiểm tra log Worker bằng wrangler tail',
    });
    try {
      c.executionCtx.waitUntil(alertTask);
    } catch {
      void alertTask;
    }
  }
  return c.json({ error: 'Internal server error' }, 500);
});

app.use('/api/*', attachSession);

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'tiemdigital-v2', timestamp: Date.now() });
});

app.route('/api', authRoutes);
app.route('/api/hub', hubRoutes);
app.route('/api/telegram', telegramRoutes);
app.route('/api/account/telegram', telegramAccountRoutes);
app.route('/api/catalog', catalogRoutes);
app.route('/api/wallet', walletRoutes);
app.route('/api/orders', orderRoutes);
app.route('/api/payments', paymentRoutes);
app.route('/api/tickets', ticketRoutes);

const adminApi = new Hono<AppEnv>();
adminApi.use('*', requireAdmin);
adminApi.route('/dashboard', adminDashboardRoutes);
adminApi.route('/categories', adminCategoryRoutes);
adminApi.route('/media', adminMediaRoutes);
adminApi.route('/products', adminProductRoutes);
adminApi.route('/stock', adminStockRoutes);
adminApi.route('/orders', adminOrderRoutes);
adminApi.route('/tickets', adminTicketRoutes);
adminApi.route('/payments', adminPaymentRoutes);
adminApi.route('/suppliers', adminSupplierRoutes);
adminApi.route('/finance', adminFinanceRoutes);
adminApi.route('/users', adminUserRoutes);
adminApi.route('/settings', adminSettingsRoutes);

app.route('/api/admin', adminApi);

app.all('*', async (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'API route not found' }, 404);
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Tiem Digital v2 API is running', 200);
});

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(handleScheduledCron(env, event.cron, event.scheduledTime));
  },
  async queue(batch: MessageBatch<{ type: string; orderId?: string }>, env: Env) {
    for (const message of batch.messages) {
      if (message.body?.type === 'fulfill_order' && message.body.orderId) {
        await fulfillOrder(env, message.body.orderId);
      }
      message.ack();
    }
  },
};
