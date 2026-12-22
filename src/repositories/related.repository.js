const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Related Repository
 * Reads that link a Product to other Products ('products', 'query_results')
 */

const PRODUCT_COLUMNS = `p.slug, p.name, b.slug AS brand_slug, b.name AS brand_name,
              c.slug AS category_slug, c.name AS category_name`;
const PRODUCT_JOINS = `FROM products p
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN categories c ON c.id = p.category_id`;

async function wrap(message, fn) {
  try {
    return await fn();
  } catch (error) {
    logger.error(message, { error: error.message });
    throw new DatabaseError(message, error);
  }
}

/** Names of the other Products recommended in completed Research Reports that recommend `name`. */
const findComparedNames = (name) =>
  wrap("Failed to find compared Products", async () =>
    (await pool.query(
      `SELECT DISTINCT rec->>'name' AS name
         FROM query_results r
         JOIN queries q ON q.id = r.query_id
         CROSS JOIN LATERAL jsonb_array_elements(r.recommendations_json) AS rec
        WHERE q.status = 'completed'
          AND r.recommendations_json @> jsonb_build_array(jsonb_build_object('name', $1::text))
          AND rec->>'name' IS NOT NULL`,
      [name],
    )).rows.map((row) => row.name));

/** Products by normalized name (rows in the same shape as findInCategory). */
const findByNormalizedNames = (normalizedNames) =>
  wrap("Failed to find Products", async () =>
    (await pool.query(
      `SELECT ${PRODUCT_COLUMNS} ${PRODUCT_JOINS} WHERE p.normalized_name = ANY($1::text[]) ORDER BY p.name`,
      [normalizedNames],
    )).rows);

/** Other Products of a Category, those of `brandSlug` first, then by name. */
const findInCategory = (categorySlug, brandSlug, excludeSlug) =>
  wrap("Failed to find Products in Category", async () =>
    (await pool.query(
      `SELECT ${PRODUCT_COLUMNS} ${PRODUCT_JOINS}
        WHERE c.slug = $1 AND p.slug <> $3
        ORDER BY (b.slug IS NOT DISTINCT FROM $2::text) DESC, p.name, p.id`,
      [categorySlug, brandSlug ?? null, excludeSlug],
    )).rows);

module.exports = { findComparedNames, findByNormalizedNames, findInCategory };
