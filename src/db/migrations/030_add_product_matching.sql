-- AI Engine API - Cross-Vendor Product matching
-- Migration: 030_add_product_matching.sql
-- Description: Product identifiers and the review list of uncertain listing matches
--              (idempotent: the runner re-runs every file)

ALTER TABLE products ADD COLUMN IF NOT EXISTS model_number VARCHAR(100);
ALTER TABLE products ADD COLUMN IF NOT EXISTS gtin VARCHAR(14);

CREATE TABLE IF NOT EXISTS uncertain_matches (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  vendor VARCHAR(255) NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  price NUMERIC(12, 2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  confidence NUMERIC(4, 3),
  reason VARCHAR(50) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, vendor, url)
);

CREATE INDEX IF NOT EXISTS idx_uncertain_matches_product ON uncertain_matches(product_id);
