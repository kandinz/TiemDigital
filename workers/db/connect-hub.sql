-- Run once on a database created before the shared hub, right before deploying the Worker that uses it.
ALTER TABLE user ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'banned'));
ALTER TABLE user ADD COLUMN hubAuthVersion INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user ADD COLUMN hubCheckedAt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN fulfillment_due INTEGER NOT NULL DEFAULT 0 CHECK (fulfillment_due IN (0, 1));
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_inbox_one_per_intent ON bank_inbox(matched_intent_id) WHERE matched_intent_id IS NOT NULL;
