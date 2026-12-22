-- AI Engine API - Saved Research
-- Migration: 070_add_saved_items.sql
-- Purpose: a signed-in shopper's saved Research Reports and Products.
-- Idempotent: the migration runner re-runs every file on every run.
-- Exactly one of query_id / product_id is set; a shopper saves each item once.

CREATE TABLE IF NOT EXISTS saved_items (
  id SERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query_id INTEGER REFERENCES queries(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((query_id IS NULL) <> (product_id IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_items_user_query
  ON saved_items(user_id, query_id) WHERE query_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_items_user_product
  ON saved_items(user_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_saved_items_user_created
  ON saved_items(user_id, created_at DESC);
