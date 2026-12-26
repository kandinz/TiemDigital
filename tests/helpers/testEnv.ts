import type { Env } from '../../workers/types.ts';
import { setAlertTransport } from '../../workers/services/notifications.ts';
import { clearSupplierAdapters } from '../../workers/suppliers/registry.ts';
import { createMockD1 } from './mockD1.ts';
import { createMockR2 } from './mockR2.ts';

export interface TestContext {
  env: Env;
  alerts: string[];
  seedUser: (opts: { id: string; email: string; username: string; role?: 'customer' | 'admin'; name?: string }) => Promise<void>;
  seedSupplier: (opts: {
    id: string;
    code: string;
    adapterKey: string;
    capabilityGroup?: 'key_and_lookup' | 'key_no_lookup' | 'no_key_with_lookup' | 'no_key_no_lookup';
    lowBalanceThresholdVnd?: number;
  }) => Promise<void>;
  seedOffer: (opts: {
    id: string;
    productId: string;
    supplierId: string;
    externalProductId: string;
    priority: number;
    costVnd: number;
  }) => Promise<void>;
}

export function createTestContext(): TestContext {
  clearSupplierAdapters();
  const { d1 } = createMockD1();
  const r2 = createMockR2();
  const alerts: string[] = [];
  setAlertTransport(async (msg) => {
    alerts.push(msg);
  });

  const env: Env = {
    DB: d1,
    TICKET_MEDIA: r2,
    ENVIRONMENT: 'test',
    APP_ORIGIN: 'http://localhost:8787',
    BETTER_AUTH_SECRET: 'test-better-auth-secret-at-least-32-characters-long',
    DELIVERY_KEY: 'test-delivery-key-at-least-32-characters-long',
    SEPAY_WEBHOOK_SECRET: 'test-sepay-secret',
  };

  return {
    env,
    alerts,
    async seedUser({ id, email, username, role = 'customer', name = username }) {
      const now = Date.now();
      await d1
        .prepare(
          `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, username, displayUsername, role)
           VALUES (?1, ?2, ?3, 1, ?4, ?4, ?5, ?5, ?6)`,
        )
        .bind(id, name, email, now, username, role)
        .run();
      await d1
        .prepare('INSERT INTO wallets (user_id, balance_vnd, created_at, updated_at) VALUES (?1, 0, ?2, ?2)')
        .bind(id, now)
        .run();
    },
    async seedSupplier({ id, code, adapterKey, capabilityGroup = 'key_and_lookup', lowBalanceThresholdVnd = 50_000 }) {
      const now = Date.now();
      await d1
        .prepare(
          `INSERT INTO suppliers (
            id, code, name, adapter_key, capability_group, base_url,
            balance_vnd, low_balance_threshold_vnd, retry_on_timeout, is_active, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, 'https://supplier.test', 1000000, ?6, 0, 1, ?7, ?7)`,
        )
        .bind(id, code, code.toUpperCase(), adapterKey, capabilityGroup, lowBalanceThresholdVnd, now)
        .run();
    },
    async seedOffer({ id, productId, supplierId, externalProductId, priority, costVnd }) {
      const now = Date.now();
      await d1
        .prepare(
          `INSERT INTO product_offers (
            id, product_id, supplier_id, external_product_id, priority, cost_vnd, is_active, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7)`,
        )
        .bind(id, productId, supplierId, externalProductId, priority, costVnd, now)
        .run();
    },
  };
}
