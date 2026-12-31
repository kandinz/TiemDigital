-- Persist supplier original currency balance and latest balance sync error.
ALTER TABLE suppliers ADD COLUMN balance_original REAL;
ALTER TABLE suppliers ADD COLUMN balance_currency TEXT;
ALTER TABLE suppliers ADD COLUMN balance_error TEXT;
