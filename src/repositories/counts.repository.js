const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Counts Repository
 * Public figures counted from stored data
 * @returns {Promise<{reportsCompleted: number, sourcesAnalysed: number, productsTracked: number}>}
 */
async function getCounts() {
  try {
    const { rows } = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM queries WHERE status = 'completed')::int AS "reportsCompleted",
         (SELECT COUNT(*) FROM sources s JOIN queries q ON q.id = s.query_id WHERE q.status = 'completed')::int AS "sourcesAnalysed",
         (SELECT COUNT(*) FROM products)::int AS "productsTracked"`,
    );
    return rows[0];
  } catch (error) {
    logger.error("Failed to count stored data", { error: error.message });
    throw new DatabaseError("Failed to count stored data", error);
  }
}

module.exports = { getCounts };
