-- AI Engine API - Tech Radar
-- Migration: 090_radar_entries.sql
-- Description: Radar Entries auto-published from approved portal feeds (ADR 0002).
--              Idempotent: the runner re-runs every file.

CREATE TABLE IF NOT EXISTS radar_entries (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  brand_id INTEGER REFERENCES brands(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  quote TEXT,
  source_portal VARCHAR(200) NOT NULL,
  source_url TEXT NOT NULL UNIQUE,
  published_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'hidden')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_radar_entries_feed ON radar_entries(category_id, status, published_at DESC);
