-- AI Engine API - Radar merge confirmation, Offer affiliate note
-- Migration: 150_radar_merge_confirmation_offers_note.sql
-- Description: tracked_products insertion id; records that a merged Radar source was confirmed by the model (not only matched by
--              title overlap). Idempotent: the runner re-runs every file.

ALTER TABLE radar_entry_sources ADD COLUMN IF NOT EXISTS model_confirmed BOOLEAN NOT NULL DEFAULT FALSE;

-- offers.is_affiliate is no longer read or written: affiliate status is derived from the
-- AFFILIATE_VENDORS configuration. The column is kept (no data migration needed).

-- Insertion order of tracked products (ties on created_at are broken by it).
ALTER TABLE tracked_products ADD COLUMN IF NOT EXISTS id BIGSERIAL;
