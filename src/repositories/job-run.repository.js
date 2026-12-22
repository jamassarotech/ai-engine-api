const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");

/**
 * Job Run Repository
 * Handles 'job_runs': one row per run of a background job
 */

async function create({ job, status, startedAt, finishedAt, counts, errorMessage }) {
  try {
    await pool.query(
      `INSERT INTO job_runs (job, status, started_at, finished_at, counts, error_message)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [job, status, startedAt, finishedAt, JSON.stringify(counts || {}), errorMessage || null],
    );
  } catch (error) {
    throw new DatabaseError("Failed to record job run", error);
  }
}

/** Newest first. */
async function listRecent(limit, job) {
  try {
    return (await pool.query(
      `SELECT id, job, status, started_at, finished_at, counts, error_message
         FROM job_runs
        WHERE ($1::text IS NULL OR job = $1)
        ORDER BY id DESC
        LIMIT $2`,
      [job || null, limit],
    )).rows;
  } catch (error) {
    throw new DatabaseError("Failed to list job runs", error);
  }
}

module.exports = { create, listRecent };
