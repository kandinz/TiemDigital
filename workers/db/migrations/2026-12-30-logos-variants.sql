-- Add logo support to categories and products, plus product_variants and order_items variant snapshot.
ALTER TABLE categories ADD COLUMN logo_url TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN logo_url TEXT NOT NULL DEFAULT '';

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

ALTER TABLE order_items ADD COLUMN variant_id TEXT;
ALTER TABLE order_items ADD COLUMN variant_name TEXT NOT NULL DEFAULT '';
