-- AI Engine API - Agentic search loop
-- Migration: 080_add_agent_metadata.sql
-- Description: How the agent ran (steps, stop reason, failures, verification) is kept with the
--              Research Report so cached reports carry it too (idempotent: the runner re-runs every file)

ALTER TABLE query_results ADD COLUMN IF NOT EXISTS agent_metadata_json JSONB;
