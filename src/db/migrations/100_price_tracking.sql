-- AI Engine API - Price tracking and alerts
-- Migration: 100_price_tracking.sql
-- Description: Products a signed-in shopper tracks. last_best_price is the lowest Offer price
--              seen at the previous check; an alert is sent only when a check goes below it.
-- Idempotent: the migration runner re-runs every file on every run.

CREATE TABLE IF NOT EXISTS tracked_products (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  last_best_price NUMERIC(12, 2),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_tracked_products_product ON tracked_products(product_id);
