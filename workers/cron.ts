import type { Env } from './types.ts';
import { getNamABankPublicConfig, getNamABankSecretConfig } from './lib/settings.ts';
import { getPaymentMailProvider } from './payments/provider.ts';
import { sendAdminTelegramAlert } from './services/notifications.ts';
import { fulfillOrder } from './services/orders.ts';
import { expireOverduePaymentIntents, processIncomingBankEmail } from './services/payments.ts';
import { pollPendingSupplierPurchases, syncActiveSupplierPrices } from './services/suppliers.ts';
import { reconcileWallets } from './services/wallet.ts';

/**
 * Định tuyến 3 lịch cron độc lập:
 * - Mỗi phút (* * * * *): đọc Gmail Nam A Bank, hết hạn phiếu quá 15 phút, dò đơn NCC đang xử lý.
 * - Mỗi 15 phút (*\/15 * * * *): đồng bộ giá vốn NCC cho sản phẩm đang bán.
 * - Mỗi ngày 02:00 UTC (0 2 * * *): đối soát sổ cái ví.
 */
export async function handleScheduledCron(env: Env, cronExpr: string): Promise<void> {
  if (cronExpr === '0 2 * * *') {
    const report = await reconcileWallets(env.DB);
    if (!report.ok) {
      await sendAdminTelegramAlert(
        env,
        `[CRITICAL] Daily wallet reconciliation failed: mismatches=${report.mismatches.length}, negatives=${report.negativeWallets}`,
      );
    }
    return;
  }

  if (cronExpr === '*/15 * * * *') {
    await syncActiveSupplierPrices(env);
    return;
  }

  await expireOverduePaymentIntents(env.DB);

  const mailProvider = getPaymentMailProvider();
  if (mailProvider) {
    try {
      const [publicConfig, secretConfig] = await Promise.all([
        getNamABankPublicConfig(env.DB),
        getNamABankSecretConfig(env.DB, env.DELIVERY_KEY),
      ]);
      if (secretConfig) {
        const messages = await mailProvider.fetchRecentMessages(publicConfig, secretConfig);
        for (const msg of messages) {
          await processIncomingBankEmail(env, msg, {
            onOrderPaid: async (orderId) => {
              await fulfillOrder(env, orderId);
            },
          });
        }
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('Gmail polling cron failed', { error: detail });
      await sendAdminTelegramAlert(
        env,
        `[PAYMENT] Gmail polling failed: ${detail}. Consider checking App Password or enabling SePay fallback.`,
      );
    }
  }

  await pollPendingSupplierPurchases(env);
}
