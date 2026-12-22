-- AI Engine API - Product images and specifications
-- Migration: 160_product_images_specs.sql
-- Description: images (array of web URLs) and key specifications (array of {label, value}) learned from the
--              shopping aggregator and stored on the Product. Idempotent: the runner re-runs every file.

ALTER TABLE products ADD COLUMN IF NOT EXISTS images_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE products ADD COLUMN IF NOT EXISTS specs_json JSONB NOT NULL DEFAULT '[]'::jsonb;
