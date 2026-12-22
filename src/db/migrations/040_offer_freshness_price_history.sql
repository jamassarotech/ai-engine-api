-- AI Engine API - Offer freshness, background refresh and price history
-- Migration: 040_offer_freshness_price_history.sql
-- Description: when a Product was last viewed (refresh eligibility) and one price-history
--              point per Offer check (idempotent: the runner re-runs every file)

ALTER TABLE products ADD COLUMN IF NOT EXISTS last_viewed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS price_history (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  vendor_id INTEGER NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  price NUMERIC(12, 2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  availability VARCHAR(20) NOT NULL DEFAULT 'in_stock',
  checked_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_price_history_product ON price_history(product_id, checked_at);
CREATE INDEX IF NOT EXISTS idx_products_last_viewed ON products(last_viewed_at);
