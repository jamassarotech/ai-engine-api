-- AI Engine API - Product view counts
-- Migration: 190_product_view_counts.sql
-- Description: views per Product per day (UTC), for the Category page's most-viewed Products.
--              Only a count is kept: nothing that identifies the visitor (no account, IP, session
--              or user agent). Idempotent: the runner re-runs every file.

CREATE TABLE IF NOT EXISTS product_view_counts (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, day)
);

CREATE INDEX IF NOT EXISTS idx_product_view_counts_day ON product_view_counts(day);
