-- Persist supplier product name and original currency/price (e.g. USD/USDT) on product_offers.
ALTER TABLE product_offers ADD COLUMN external_product_name TEXT NOT NULL DEFAULT '';
ALTER TABLE product_offers ADD COLUMN original_price REAL;
ALTER TABLE product_offers ADD COLUMN original_currency TEXT;
