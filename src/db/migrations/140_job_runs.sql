-- AI Engine API - background job runs
-- Migration: 140_job_runs.sql
-- Description: one row per run of a background job (Offer refresh, Radar ingestion) so failed or
--              partial runs are visible on the admin area (GET /api/admin/job-runs).
--              Idempotent: the runner re-runs every file.

CREATE TABLE IF NOT EXISTS job_runs (
  id SERIAL PRIMARY KEY,
  job VARCHAR(50) NOT NULL,
  status VARCHAR(10) NOT NULL CHECK (status IN ('ok', 'partial', 'failed')),
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL,
  counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_job_runs_job ON job_runs(job, id DESC);
