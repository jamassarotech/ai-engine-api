const jobRunRepository = require("../repositories/job-run.repository");
const clock = require("../utils/clock");
const { safeErrorText } = require("../utils/safe-error");
const logger = require("../utils/logger");

/**
 * Job Run Service
 * Records every run of a background job (start, end, status, counts, error) so failed or
 * partial runs are visible to the operator, not only in the logs.
 */

/**
 * Run `fn` and record it. `fn` returns its counts; a `status` ("ok" | "partial" | "failed") in
 * the counts is lifted out and stored as the run status (default "ok"). An error is recorded
 * as a failed run and rethrown.
 */
async function recordRun(job, fn) {
  const startedAt = clock.now();
  let counts;
  try {
    counts = await fn();
  } catch (error) {
    await save({ job, status: "failed", startedAt, counts: {}, errorMessage: safeErrorText(error) });
    throw error;
  }
  const { status = "ok", ...rest } = counts || {};
  await save({ job, status, startedAt, counts: rest, errorMessage: rest.error ? safeErrorText(rest.error) : null });
  return counts;
}

async function save({ job, status, startedAt, counts, errorMessage }) {
  try {
    await jobRunRepository.create({ job, status, startedAt, finishedAt: clock.now(), counts, errorMessage });
  } catch (error) {
    logger.error("Could not record job run", { job, error: error.message });
  }
}

/** @param {{limit?: number, job?: string}} [filters] */
async function listRuns({ limit = 50, job } = {}) {
  const rows = await jobRunRepository.listRecent(limit, job);
  return {
    runs: rows.map((r) => ({
      id: r.id,
      job: r.job,
      status: r.status,
      startedAt: new Date(r.started_at).toISOString(),
      finishedAt: new Date(r.finished_at).toISOString(),
      counts: r.counts,
      error: r.error_message,
    })),
  };
}

module.exports = { recordRun, listRuns };
