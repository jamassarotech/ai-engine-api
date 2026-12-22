const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Product Views Repository
 * Daily view counts per Product. Nothing about the visitor is stored.
 */

const utcDay = (date) => date.toISOString().slice(0, 10);

/** Count one view of a Product at `at` */
async function recordView(productId, at) {
  try {
    await pool.query(
      `INSERT INTO product_view_counts (product_id, day, views) VALUES ($1, $2, 1)
       ON CONFLICT (product_id, day) DO UPDATE SET views = product_view_counts.views + 1`,
      [productId, utcDay(at)],
    );
  } catch (error) {
    logger.error("Failed to record product view", { error: error.message, productId });
    throw new DatabaseError("Failed to record product view", error);
  }
}

/** The Category's Products with the most views on or after `since`, most viewed first */
async function findMostViewed(categoryId, since, limit) {
  try {
    return (await pool.query(
      `SELECT p.slug, p.name, b.name AS brand_name, t.name AS type_name, SUM(v.views)::int AS views
       FROM product_view_counts v
       JOIN products p ON p.id = v.product_id
       LEFT JOIN brands b ON b.id = p.brand_id
       LEFT JOIN product_types t ON t.id = p.product_type_id
       WHERE p.category_id = $1 AND v.day >= $2
       GROUP BY p.id, b.name, t.name
       ORDER BY views DESC, p.name
       LIMIT $3`,
      [categoryId, utcDay(since), limit],
    )).rows;
  } catch (error) {
    logger.error("Failed to list most-viewed products", { error: error.message, categoryId });
    throw new DatabaseError("Failed to list most-viewed products", error);
  }
}

module.exports = { recordView, findMostViewed };
