import type { Env } from './types.ts';
import {
  ensureTelegramWebhook,
  resolveTelegramBotConfig,
  sendStructuredAdminAlert,
} from './services/notifications.ts';
import { fulfillPaidOrders } from './services/orders.ts';
import { expireOverduePaymentIntents } from './services/payments.ts';
import {
  pollPendingSupplierPurchases,
  syncActiveSupplierBalances,
  syncActiveSupplierPrices,
} from './services/suppliers.ts';
import {
  cleanupOldTelegramBroadcasts,
  processPendingTelegramBroadcasts,
} from './services/telegramBroadcast.ts';
import { cleanupExpiredTelegramLinkTokens } from './services/telegramLink.ts';
import { deleteExpiredSessions } from './services/users.ts';
import { reconcileWallets } from './services/wallet.ts';

const DAILY_JOB_UTC_HOUR = 2;

/** Mỗi ngày một lần: đối soát sổ cái ví, dọn phiên hết hạn và dữ liệu Telegram cũ. */
async function runDailyJobs(env: Env, nowMs: number): Promise<void> {
  await deleteExpiredSessions(env.DB, nowMs);
  await cleanupExpiredTelegramLinkTokens(env.DB, nowMs);
  await cleanupOldTelegramBroadcasts(env.DB, nowMs);
  const report = await reconcileWallets(env.DB);
  if (!report.ok) {
    await sendStructuredAdminAlert(env, {
      icon: '🚨',
      title: 'CẢNH BÁO KHẨN · LỆCH SỔ CÁI VÍ',
      fields: [
        { label: 'Tài khoản lệch', value: String(report.mismatches.length) },
        { label: 'Ví số dư âm', value: String(report.negativeWallets) },
      ],
      action: 'Dừng cộng/trừ ví thủ công và kiểm tra ngay',
      actionLabel: 'Quản trị → Đối soát ví',
      actionPath: '/admin/finance',
      buttons: [[{ text: '🔄 Chạy đối soát lại', callback_data: 'fr' }]],
    });
  }
}

/**
 * Định tuyến 2 lịch cron:
 * - Mỗi phút (* * * * *): giao các đơn vừa nhận tiền, hết hạn phiếu quá 15 phút và tự hủy đơn chưa thanh toán tương ứng, dò đơn NCC đang xử lý.
 * - Mỗi 15 phút (*\/15 * * * *): đồng bộ giá vốn NCC; lượt 02:00 UTC làm thêm việc hằng ngày, vì tài khoản Cloudflare
 *   miễn phí chỉ có 5 lịch cho mọi Worker nên không dành riêng một lịch cho nó.
 */
export async function handleScheduledCron(env: Env, cronExpr: string, scheduledMs: number): Promise<void> {
  if (cronExpr === '*/15 * * * *') {
    const scheduled = new Date(scheduledMs);
    if (scheduled.getUTCHours() === DAILY_JOB_UTC_HOUR && scheduled.getUTCMinutes() === 0) {
      await runDailyJobs(env, scheduledMs);
    }
    try {
      await syncActiveSupplierBalances(env, scheduledMs);
    } catch (error) {
      console.error('Scheduled supplier balance sync failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    await syncActiveSupplierPrices(env, scheduledMs);
    return;
  }

  await fulfillPaidOrders(env);
  await expireOverduePaymentIntents(env.DB);
  await pollPendingSupplierPurchases(env);

  const botConfig = await resolveTelegramBotConfig(env);
  if (botConfig) {
    if (env.APP_ORIGIN?.trim().startsWith('https://') && (botConfig.alertsEnabled || botConfig.shopEnabled)) {
      await ensureTelegramWebhook(env, botConfig.botToken).catch((error) => {
        console.warn('Scheduled Telegram webhook sync failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
    if (botConfig.broadcastEnabled) {
      await processPendingTelegramBroadcasts(env, scheduledMs, { maxSends: 25 });
    }
  }
}
