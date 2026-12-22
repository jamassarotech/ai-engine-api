const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Saved Repository
 * Handles the 'saved_items' table. Every query is scoped to one user_id.
 */

const COLUMN = { report: "query_id", product: "product_id" };

async function run(sql, params, message) {
  try {
    return await pool.query(sql, params);
  } catch (error) {
    logger.error(message, { error: error.message });
    throw new DatabaseError(message, error);
  }
}

/**
 * @returns {Promise<boolean>} true if newly saved, false if it was already saved
 */
async function add(userId, type, targetId) {
  const column = COLUMN[type];
  const result = await run(
    `INSERT INTO saved_items (user_id, ${column}) VALUES ($1, $2)
     ON CONFLICT DO NOTHING RETURNING id`,
    [userId, targetId],
    "Failed to save item",
  );
  return result.rowCount === 1;
}

/**
 * @returns {Promise<boolean>} true if something was removed
 */
async function remove(userId, type, targetId) {
  const column = COLUMN[type];
  const result = await run(
    `DELETE FROM saved_items WHERE user_id = $1 AND ${column} = $2`,
    [userId, targetId],
    "Failed to unsave item",
  );
  return result.rowCount > 0;
}

/**
 * A user's saved items, newest first (serial id order: equal timestamps never tie), with what the cards need.
 */
async function listForUser(userId) {
  const result = await run(
    `SELECT s.id, s.created_at AS saved_at,
            CASE WHEN s.query_id IS NOT NULL THEN 'report' ELSE 'product' END AS type,
            COALESCE(q.slug, p.slug) AS slug,
            COALESCE(r.summary->>'title', q.original_query, p.name) AS title,
            r.summary->>'verdict' AS verdict,
            r.confidence,
            r.generated_at,
            CASE WHEN q.id IS NOT NULL
                 THEN (SELECT COUNT(*)::int FROM sources so WHERE so.query_id = q.id) END AS source_count
       FROM saved_items s
       LEFT JOIN queries q ON q.id = s.query_id
       LEFT JOIN query_results r ON r.query_id = q.id
       LEFT JOIN products p ON p.id = s.product_id
      WHERE s.user_id = $1
      ORDER BY s.id DESC`,
    [userId],
    "Failed to list saved items",
  );
  return result.rows;
}

module.exports = { add, remove, listForUser };
