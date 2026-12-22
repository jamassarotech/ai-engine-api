-- AI Engine API - Tech Radar: reports and merged sources
-- Migration: 120_radar_reports_sources.sql
-- Description: public "report a problem" actions (ADR 0002 guardrail 4) and several cited
--              sources per Radar Entry. Idempotent: the runner re-runs every file.

-- One report per client per entry. resolved_at is set when an admin restores the entry.
CREATE TABLE IF NOT EXISTS radar_reports (
  id SERIAL PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES radar_entries(id) ON DELETE CASCADE,
  client_hash VARCHAR(64) NOT NULL,
  reason TEXT NOT NULL,
  reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (entry_id, client_hash)
);

-- Every source an entry cites (its primary source is the first row).
CREATE TABLE IF NOT EXISTS radar_entry_sources (
  id SERIAL PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES radar_entries(id) ON DELETE CASCADE,
  portal VARCHAR(200) NOT NULL,
  url TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_radar_entry_sources_entry ON radar_entry_sources(entry_id, id);

-- Entries published before this migration cite their single source.
INSERT INTO radar_entry_sources (entry_id, portal, url)
SELECT id, source_portal, source_url FROM radar_entries ORDER BY id
ON CONFLICT (url) DO NOTHING;
