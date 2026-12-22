const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");
const { reportRecommends } = require("./report-match");

/**
 * Product Evidence Repository
 * Reads the stored evidence of the Research Reports that cover a Product (read-only).
 */

/**
 * The Research Report to show for a Product: among the reports recommending it, the newest whose
 * claims were verified, else the newest of all.
 * @param {string} name - Product name as the reports recommend it
 * @returns {Promise<?Object>} report row with its Query slug, or null
 */
async function findBestReport(name) {
  try {
    const result = await pool.query(
      `SELECT q.id AS query_id, q.slug AS query_slug, q.original_query,
              jsonb_array_length(r.recommendations_json) AS recommendation_count,
              r.generated_at, r.confidence, r.pros_json, r.cons_json, r.warnings_json, r.quotes_json,
              COALESCE(r.agent_metadata_json->'verification'->>'unverified', 'false') <> 'true'
                AND r.agent_metadata_json->'verification' IS NOT NULL AS verified
       FROM query_results r
       JOIN queries q ON q.id = r.query_id
       WHERE ${reportRecommends(1)}
       ORDER BY verified DESC, r.generated_at DESC, r.id DESC
       LIMIT 1`,
      [name],
    );
    return result.rows[0] || null;
  } catch (error) {
    logger.error("Failed to find report evidence", { error: error.message, name });
    throw new DatabaseError("Failed to find report evidence", error);
  }
}

/** Every source gathered for a Query, best first. */
async function findSources(queryId) {
  try {
    const result = await pool.query(
      `SELECT source_type, title, url, author, published_at, text, score
       FROM sources WHERE query_id = $1 ORDER BY score DESC NULLS LAST, id`,
      [queryId],
    );
    return result.rows;
  } catch (error) {
    logger.error("Failed to find report sources", { error: error.message, queryId });
    throw new DatabaseError("Failed to find report sources", error);
  }
}

module.exports = { findBestReport, findSources };
