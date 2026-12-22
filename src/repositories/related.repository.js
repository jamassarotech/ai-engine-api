const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");
const { reportRecommends } = require("./report-match");

/**
 * Related Repository
 * Reads that link a Product to other Products ('products', 'query_results')
 */

const PRODUCT_COLUMNS = `p.slug, p.name, b.slug AS brand_slug, b.name AS brand_name,
              c.slug AS category_slug, c.name AS category_name`;
const PRODUCT_JOINS = `FROM products p
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN categories c ON c.id = p.category_id`;

/** Names of the other Products recommended in completed Research Reports that recommend `name` (at most `limit`). */
async function findComparedNames(name, limit) {
  try {
    const result = await pool.query(
      `SELECT DISTINCT rec->>'name' AS name
         FROM query_results r
         JOIN queries q ON q.id = r.query_id
         CROSS JOIN LATERAL jsonb_array_elements(r.recommendations_json) AS rec
        WHERE ${reportRecommends(1)}
          AND rec->>'name' IS NOT NULL
          AND rec->>'name' <> $1::text
        ORDER BY name
        LIMIT $2`,
      [name, limit],
    );
    return result.rows.map((row) => row.name);
  } catch (error) {
    logger.error("Failed to find compared Products", { error: error.message });
    throw new DatabaseError("Failed to find compared Products", error);
  }
}

/** Products by normalized name (rows in the same shape as findInCategory). */
async function findByNormalizedNames(normalizedNames) {
  try {
    const result = await pool.query(
      `SELECT ${PRODUCT_COLUMNS} ${PRODUCT_JOINS} WHERE p.normalized_name = ANY($1::text[]) ORDER BY p.name`,
      [normalizedNames],
    );
    return result.rows;
  } catch (error) {
    logger.error("Failed to find Products", { error: error.message });
    throw new DatabaseError("Failed to find Products", error);
  }
}

/** Up to `limit` other Products of a Category, those of `brandSlug` first, then by name. */
async function findInCategory(categorySlug, brandSlug, excludeSlug, limit) {
  try {
    const result = await pool.query(
      `SELECT ${PRODUCT_COLUMNS} ${PRODUCT_JOINS}
        WHERE c.slug = $1 AND p.slug <> $3
        ORDER BY (b.slug IS NOT DISTINCT FROM $2::text) DESC, p.name, p.id
        LIMIT $4`,
      [categorySlug, brandSlug ?? null, excludeSlug, limit],
    );
    return result.rows;
  } catch (error) {
    logger.error("Failed to find Products in Category", { error: error.message });
    throw new DatabaseError("Failed to find Products in Category", error);
  }
}

module.exports = { findComparedNames, findByNormalizedNames, findInCategory };
