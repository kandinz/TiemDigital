export type UserRole = 'customer' | 'admin';

export type FulfillmentMode = 'stock' | 'supplier' | 'manual' | 'stock_then_supplier';
export type PricingMode = 'auto_margin' | 'fixed';
export type SaleStatus =
  | 'active'
  | 'paused_price_anomaly'
  | 'paused_loss_risk'
  | 'out_of_stock'
  | 'archived';

export type WarrantyType = 'none' | 'days' | 'months' | 'lifetime';

export type OrderStatus =
  | 'pending_payment'
  | 'preparing'
  | 'partial'
  | 'delivered'
  | 'cancelled';

export type PaymentMethod = 'wallet' | 'bank_qr';
export type PaymentStatus = 'unpaid' | 'paid';

export type LedgerEntryType =
  | 'topup'
  | 'topup_promo'
  | 'order_debit'
  | 'admin_credit'
  | 'admin_debit';

export type SupplierCapabilityGroup =
  | 'key_and_lookup'
  | 'key_no_lookup'
  | 'no_key_with_lookup'
  | 'no_key_no_lookup';

export type SupplierPurchaseStatus =
  | 'pending_call'
  | 'processing'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'uncertain'
  | 'escalated_ticket';

export type PaymentIntentKind = 'order' | 'wallet_topup';
export type PaymentIntentStatus = 'pending' | 'matched' | 'expired' | 'cancelled';

export type TicketCategory =
  | 'fulfillment_issue'
  | 'warranty_claim'
  | 'payment_issue'
  | 'general_support';

export type TicketStatus = 'open' | 'in_progress' | 'resolved' | 'rejected';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export type TicketResolutionAction =
  | 'replace_from_stock'
  | 'replace_manual'
  | 'manual_fulfill'
  | 'manual_wallet_credit'
  | 'reject'
  | 'note_only';

export type SupplierClaimStatus = 'none' | 'pending' | 'recovered' | 'rejected';

export interface Env {
  DB: D1Database;
  TICKET_MEDIA: KVNamespace;
  ASSETS?: Fetcher;
  EVENTS?: Queue;
  ENVIRONMENT: string;
  APP_ORIGIN: string;
  DELIVERY_KEY: string;
  /** Địa chỉ trung tâm tài khoản và thanh toán. */
  HUB_URL?: string;
  /** Khóa chung với trung tâm, bằng SHOP_SECRET ở đó. */
  HUB_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
}

export interface SessionUser {
  id: string;
  name: string;
  username: string;
  role: UserRole;
  telegramChatId: string | null;
}

export interface AppVariables {
  user: SessionUser | null;
}

export interface AppEnv {
  Bindings: Env;
  Variables: AppVariables;
}
