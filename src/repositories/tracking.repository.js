const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Tracking Repository
 * Handles the 'tracked_products' table. Every read and write is scoped to one user.
 */

async function run(description, sql, params) {
  try {
    return await pool.query(sql, params);
  } catch (error) {
    logger.error(`Failed to ${description}`, { error: error.message });
    throw new DatabaseError(`Failed to ${description}`, error);
  }
}

async function track(userId, productId, bestPrice, at) {
  await run(
    "track product",
    `INSERT INTO tracked_products (user_id, product_id, last_best_price, created_at)
     VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, product_id) DO NOTHING`,
    [userId, productId, bestPrice, at],
  );
}

async function untrack(userId, productId) {
  await run("stop tracking product", "DELETE FROM tracked_products WHERE user_id = $1 AND product_id = $2", [
    userId,
    productId,
  ]);
}

async function findByUser(userId) {
  const result = await run(
    "list tracked products",
    `SELECT p.slug, p.name, t.created_at
     FROM tracked_products t JOIN products p ON p.id = t.product_id
     WHERE t.user_id = $1 ORDER BY t.created_at DESC, p.name ASC`,
    [userId],
  );
  return result.rows;
}

/**
 * Record the best price seen by a check for every shopper tracking the Product, and return the
 * shoppers whose previous baseline was higher (a drop). The baseline moves in the same statement,
 * so a drop is reported exactly once.
 * @returns {Promise<Array<{email, previous_price}>>}
 */
async function recordBestPrice(productId, bestPrice) {
  const result = await run(
    "record best price",
    `WITH before AS (
       SELECT user_id, last_best_price FROM tracked_products WHERE product_id = $1 FOR UPDATE
     ), moved AS (
       UPDATE tracked_products t SET last_best_price = $2
       FROM before b WHERE t.user_id = b.user_id AND t.product_id = $1
       RETURNING t.user_id
     )
     SELECT u.email, b.last_best_price::float AS previous_price
     FROM before b JOIN users u ON u.id = b.user_id
     WHERE b.last_best_price IS NOT NULL AND b.last_best_price > $2`,
    [productId, bestPrice],
  );
  return result.rows;
}

/**
 * Price changes (a Vendor's price differing from its previous history point) for the user's
 * tracked Products since tracking began, newest first.
 */
async function findActivity(userId, limit) {
  const result = await run(
    "find price activity",
    `SELECT * FROM (
       SELECT p.slug, p.name, v.name AS vendor, h.currency, h.checked_at,
              h.price::float AS price,
              LAG(h.price) OVER (PARTITION BY h.product_id, h.vendor_id ORDER BY h.checked_at, h.id)::float AS previous_price,
              t.created_at AS tracked_at
       FROM tracked_products t
       JOIN products p ON p.id = t.product_id
       JOIN price_history h ON h.product_id = t.product_id
       JOIN vendors v ON v.id = h.vendor_id
       WHERE t.user_id = $1
     ) x
     WHERE previous_price IS NOT NULL AND price <> previous_price AND checked_at >= tracked_at
     ORDER BY checked_at DESC, slug ASC, vendor ASC
     LIMIT $2`,
    [userId, limit],
  );
  return result.rows;
}

module.exports = { track, untrack, findByUser, recordBestPrice, findActivity };
