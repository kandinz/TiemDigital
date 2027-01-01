-- Tiem Digital v2 - Clean Cloudflare D1 Schema (SQLite)
-- All monetary amounts are integer VND. Timestamps are Unix epoch milliseconds.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- 1. Users and sessions. Passwords, bans and roles live in the shared hub; this is a copy keyed by the same id.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  -- The hub has no email. The column stays because the live table requires it, and always equals id.
  email TEXT NOT NULL UNIQUE,
  emailVerified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  username TEXT UNIQUE,
  displayUsername TEXT,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
  telegramChatId TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'banned')),
  hubAuthVersion INTEGER NOT NULL DEFAULT 0,
  hubCheckedAt INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY NOT NULL,
  expiresAt INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_session_user_id ON session(userId);
CREATE INDEX IF NOT EXISTS idx_session_token ON session(token);

-- ---------------------------------------------------------------------------
-- 2. Wallets & immutable ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wallets (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  balance_vnd INTEGER NOT NULL DEFAULT 0 CHECK (balance_vnd >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('topup', 'topup_promo', 'order_debit', 'admin_credit', 'admin_debit')),
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd != 0),
  balance_after_vnd INTEGER NOT NULL CHECK (balance_after_vnd >= 0),
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wallet_ledger_user_created ON wallet_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_ledger_reference ON wallet_ledger(reference_type, reference_id);

CREATE TRIGGER IF NOT EXISTS trg_wallet_ledger_no_update
BEFORE UPDATE ON wallet_ledger
BEGIN
  SELECT RAISE(ABORT, 'wallet_ledger is immutable and cannot be updated');
END;

CREATE TRIGGER IF NOT EXISTS trg_wallet_ledger_no_delete
BEFORE DELETE ON wallet_ledger
BEGIN
  SELECT RAISE(ABORT, 'wallet_ledger is immutable and cannot be deleted');
END;

-- ---------------------------------------------------------------------------
-- 3. Catalog, suppliers, multi-source offers & encrypted stock
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  logo_url TEXT NOT NULL DEFAULT '',
  default_margin_pct REAL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  adapter_key TEXT NOT NULL,
  capability_group TEXT NOT NULL CHECK (capability_group IN (
    'key_and_lookup',
    'key_no_lookup',
    'no_key_with_lookup',
    'no_key_no_lookup'
  )),
  base_url TEXT NOT NULL DEFAULT '',
  api_key_encrypted TEXT,
  bot_url TEXT,
  badge_color TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  balance_vnd INTEGER NOT NULL DEFAULT 0,
  balance_original REAL,
  balance_currency TEXT,
  balance_error TEXT,
  low_balance_threshold_vnd INTEGER NOT NULL DEFAULT 200000,
  retry_on_timeout INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_synced_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_description TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  logo_url TEXT NOT NULL DEFAULT '',
  fulfillment_mode TEXT NOT NULL CHECK (fulfillment_mode IN ('stock', 'supplier', 'manual', 'stock_then_supplier')),
  pricing_mode TEXT NOT NULL DEFAULT 'fixed' CHECK (pricing_mode IN ('auto_margin', 'fixed')),
  margin_pct REAL,
  cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (cost_vnd >= 0),
  price_vnd INTEGER NOT NULL CHECK (price_vnd >= 0 AND price_vnd <= 100000000),
  pending_cost_vnd INTEGER,
  sale_status TEXT NOT NULL DEFAULT 'active' CHECK (sale_status IN (
    'active',
    'paused_price_anomaly',
    'paused_loss_risk',
    'out_of_stock',
    'archived'
  )),
  pause_reason TEXT,
  warranty_type TEXT NOT NULL DEFAULT 'none' CHECK (warranty_type IN ('none', 'days', 'months', 'lifetime')),
  warranty_duration INTEGER NOT NULL DEFAULT 0 CHECK (warranty_duration >= 0),
  warranty_terms TEXT NOT NULL DEFAULT '',
  customer_input_required INTEGER NOT NULL DEFAULT 0,
  customer_input_label TEXT NOT NULL DEFAULT '',
  customer_input_placeholder TEXT NOT NULL DEFAULT '',
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_category_status ON products(category_id, sale_status);

CREATE TABLE IF NOT EXISTS product_variants (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_vnd INTEGER NOT NULL CHECK (price_vnd >= 0 AND price_vnd <= 100000000),
  cost_vnd INTEGER CHECK (cost_vnd IS NULL OR cost_vnd >= 0),
  warranty_type TEXT NOT NULL DEFAULT 'none' CHECK (warranty_type IN ('none', 'days', 'months', 'lifetime')),
  warranty_duration INTEGER NOT NULL DEFAULT 0 CHECK (warranty_duration >= 0),
  warranty_terms TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_product_variants_product ON product_variants(product_id, sort_order ASC);

CREATE TABLE IF NOT EXISTS product_offers (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  external_product_id TEXT NOT NULL,
  external_product_name TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 1,
  cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (cost_vnd >= 0),
  original_price REAL,
  original_currency TEXT,
  stock_count INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_checked_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(product_id, supplier_id, external_product_id)
);
CREATE INDEX IF NOT EXISTS idx_product_offers_lookup ON product_offers(product_id, is_active, priority ASC);

CREATE TABLE IF NOT EXISTS stock_items (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  payload_encrypted TEXT NOT NULL,
  cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (cost_vnd >= 0),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'sold', 'defective')),
  order_item_id TEXT,
  delivered_item_id TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  sold_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_stock_items_available ON stock_items(product_id, status, created_at ASC);

-- ---------------------------------------------------------------------------
-- 4. Orders, order items, supplier purchases & delivered items
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY NOT NULL,
  order_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES user(id),
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'preparing', 'partial', 'delivered', 'cancelled')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('wallet', 'bank_qr')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid', 'paid')),
  total_vnd INTEGER NOT NULL CHECK (total_vnd >= 0),
  cost_total_vnd INTEGER NOT NULL DEFAULT 0 CHECK (cost_total_vnd >= 0),
  idempotency_key TEXT NOT NULL,
  customer_note TEXT NOT NULL DEFAULT '',
  paid_at INTEGER,
  delivered_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- 1 from the moment a bank transfer pays the order until immediate fulfillment or cron claims it.
  fulfillment_due INTEGER NOT NULL DEFAULT 0 CHECK (fulfillment_due IN (0, 1)),
  UNIQUE(user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, payment_status);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  variant_id TEXT,
  variant_name TEXT NOT NULL DEFAULT '',
  product_name TEXT NOT NULL,
  fulfillment_mode TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  delivered_quantity INTEGER NOT NULL DEFAULT 0 CHECK (delivered_quantity >= 0),
  unit_price_vnd INTEGER NOT NULL CHECK (unit_price_vnd >= 0),
  unit_cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_vnd >= 0),
  warranty_type TEXT NOT NULL,
  warranty_duration INTEGER NOT NULL,
  warranty_terms TEXT NOT NULL DEFAULT '',
  customer_input_value TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);

CREATE TABLE IF NOT EXISTS supplier_purchases (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id),
  order_item_id TEXT NOT NULL REFERENCES order_items(id),
  offer_id TEXT REFERENCES product_offers(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  purchase_key TEXT NOT NULL UNIQUE,
  external_product_id TEXT NOT NULL,
  quantity_requested INTEGER NOT NULL CHECK (quantity_requested > 0),
  quantity_delivered INTEGER NOT NULL DEFAULT 0 CHECK (quantity_delivered >= 0),
  unit_cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_vnd >= 0),
  total_cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_vnd >= 0),
  supplier_order_id TEXT,
  status TEXT NOT NULL CHECK (status IN (
    'pending_call',
    'processing',
    'succeeded',
    'partial',
    'failed',
    'uncertain',
    'escalated_ticket'
  )),
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_poll_at INTEGER,
  last_error TEXT,
  raw_summary TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supplier_purchases_poll ON supplier_purchases(status, next_poll_at);
CREATE INDEX IF NOT EXISTS idx_supplier_purchases_order_item ON supplier_purchases(order_item_id);

CREATE TABLE IF NOT EXISTS delivered_items (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id),
  order_item_id TEXT NOT NULL REFERENCES order_items(id),
  payload_encrypted TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('stock', 'supplier', 'manual', 'replacement_stock', 'replacement_manual')),
  supplier_id TEXT REFERENCES suppliers(id),
  supplier_purchase_id TEXT REFERENCES supplier_purchases(id),
  cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK (cost_vnd >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'replaced', 'revoked')),
  replaced_by_item_id TEXT REFERENCES delivered_items(id),
  warranty_type TEXT NOT NULL,
  warranty_expires_at INTEGER,
  delivered_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_delivered_items_order ON delivered_items(order_id);
CREATE INDEX IF NOT EXISTS idx_delivered_items_item ON delivered_items(order_item_id);
CREATE INDEX IF NOT EXISTS idx_delivered_items_supplier ON delivered_items(supplier_id);

-- ---------------------------------------------------------------------------
-- 5. Payment intents (shared unique amount sequence) & bank inbox
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_intents (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('order', 'wallet_topup')),
  user_id TEXT NOT NULL REFERENCES user(id),
  order_id TEXT REFERENCES orders(id),
  original_vnd INTEGER NOT NULL CHECK (original_vnd > 0),
  discount_vnd INTEGER NOT NULL CHECK (discount_vnd >= 0 AND discount_vnd < 500),
  payable_vnd INTEGER NOT NULL CHECK (payable_vnd > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'matched', 'expired', 'late_ticketed', 'cancelled')),
  bank_code TEXT NOT NULL DEFAULT '970428',
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  qr_url TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  reservation_until INTEGER NOT NULL,
  matched_inbox_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_intents_user ON payment_intents(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_intents_order ON payment_intents(order_id);

CREATE TABLE IF NOT EXISTS bank_inbox (
  id TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('gmail_namabank', 'sepay')),
  external_message_id TEXT NOT NULL UNIQUE,
  sender_address TEXT NOT NULL DEFAULT '',
  auth_header_verified INTEGER NOT NULL DEFAULT 0,
  account_number_masked TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  amount_vnd INTEGER NOT NULL,
  bank_timestamp_ms INTEGER NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  raw_excerpt TEXT NOT NULL DEFAULT '',
  match_status TEXT NOT NULL CHECK (match_status IN (
    'matched',
    'unmatched',
    'late_matched_ticket',
    'spoof_rejected',
    'manually_assigned'
  )),
  matched_intent_id TEXT REFERENCES payment_intents(id),
  assigned_by TEXT,
  assigned_note TEXT,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bank_inbox_status ON bank_inbox(match_status, received_at DESC);
-- One transfer pays an intent; any other transfer goes to the wallet.
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_inbox_one_per_intent ON bank_inbox(matched_intent_id) WHERE matched_intent_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 6. Unified Ticket-First system (Warranty, Fulfillment, Payment, Support)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY NOT NULL,
  ticket_code TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES user(id),
  category TEXT NOT NULL CHECK (category IN ('fulfillment_issue', 'warranty_claim', 'payment_issue', 'general_support')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'rejected')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  reason_code TEXT,
  order_id TEXT REFERENCES orders(id),
  order_item_id TEXT REFERENCES order_items(id),
  delivered_item_id TEXT REFERENCES delivered_items(id),
  bank_inbox_id TEXT REFERENCES bank_inbox(id),
  supplier_id TEXT REFERENCES suppliers(id),
  resolution_action TEXT CHECK (resolution_action IS NULL OR resolution_action IN (
    'replace_from_stock',
    'replace_manual',
    'manual_fulfill',
    'assign_payment',
    'manual_wallet_credit',
    'reject',
    'note_only'
  )),
  resolution_note TEXT,
  resolution_credit_vnd INTEGER NOT NULL DEFAULT 0 CHECK (resolution_credit_vnd >= 0),
  resolution_idempotency_key TEXT UNIQUE,
  supplier_claim_status TEXT NOT NULL DEFAULT 'none' CHECK (supplier_claim_status IN ('none', 'pending', 'recovered', 'rejected')),
  supplier_recovered_vnd INTEGER NOT NULL DEFAULT 0 CHECK (supplier_recovered_vnd >= 0),
  resolved_by TEXT,
  resolved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_status_category ON tickets(status, category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_supplier ON tickets(supplier_id, category);

-- Enforce max 1 open or in_progress warranty claim per delivered item unit.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_warranty_per_item
ON tickets(delivered_item_id)
WHERE category = 'warranty_claim' AND delivered_item_id IS NOT NULL AND status IN ('open', 'in_progress');

CREATE TABLE IF NOT EXISTS ticket_messages (
  id TEXT PRIMARY KEY NOT NULL,
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id TEXT,
  author_role TEXT NOT NULL CHECK (author_role IN ('customer', 'admin', 'system')),
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON ticket_messages(ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS ticket_attachments (
  id TEXT PRIMARY KEY NOT NULL,
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  uploaded_by TEXT NOT NULL REFERENCES user(id),
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  storage_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_attachments_ticket ON ticket_attachments(ticket_id);

-- ---------------------------------------------------------------------------
-- 7. System settings & audit logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  is_encrypted INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT,
  actor_role TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warn', 'critical')),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_severity ON audit_logs(severity, created_at DESC);

-- ---------------------------------------------------------------------------
-- 8. Telegram storefront subscribers, account linking & product broadcasts
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_user_telegram_chat_id ON user(telegramChatId);

CREATE TABLE IF NOT EXISTS telegram_subscribers (
  chat_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT UNIQUE REFERENCES user(id) ON DELETE SET NULL,
  telegram_username TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  notify_products INTEGER NOT NULL DEFAULT 1 CHECK (notify_products IN (0, 1)),
  is_blocked INTEGER NOT NULL DEFAULT 0 CHECK (is_blocked IN (0, 1)),
  state_kind TEXT,
  state_json TEXT,
  state_expires_at INTEGER,
  linked_at INTEGER,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_telegram_subscribers_user ON telegram_subscribers(user_id);
CREATE INDEX IF NOT EXISTS idx_telegram_subscribers_notify ON telegram_subscribers(notify_products, is_blocked);

CREATE TABLE IF NOT EXISTS telegram_link_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  short_code TEXT UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('web_to_tg', 'tg_to_web')),
  user_id TEXT REFERENCES user(id) ON DELETE CASCADE,
  chat_id TEXT,
  telegram_username TEXT NOT NULL DEFAULT '',
  telegram_name TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_expires ON telegram_link_tokens(expires_at);

CREATE TABLE IF NOT EXISTS telegram_broadcasts (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new_product', 'restock')),
  product_id TEXT NOT NULL,
  message_html TEXT NOT NULL,
  reply_markup_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
  last_subscriber_rowid INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  channel_sent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_telegram_broadcasts_status ON telegram_broadcasts(status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_telegram_broadcasts_dedup ON telegram_broadcasts(product_id, kind, created_at DESC);
