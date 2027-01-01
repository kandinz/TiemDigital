-- Telegram storefront subscribers, 2-way account linking & product broadcasts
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
