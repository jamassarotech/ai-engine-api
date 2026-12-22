/**
 * Values shared across the API (and mirrored as union types in the web app).
 */

/** Kinds of Saved Item. */
const SAVED_TYPES = Object.freeze({ PRODUCT: "product", REPORT: "report" });

/** Why the search agent stopped gathering evidence (metadata.agent.stopReason). */
const STOP_REASONS = Object.freeze({
  COMPLETED: "completed",
  STEP_CAP: "step_cap",
  SPEND_CAP: "spend_cap",
  BUDGET_EXHAUSTED: "budget_exhausted",
});

/** Background jobs recorded in job_runs. */
const JOBS = Object.freeze({ OFFER_REFRESH: "offer_refresh", RADAR_INGEST: "radar_ingest" });

module.exports = { SAVED_TYPES, STOP_REASONS, JOBS };
