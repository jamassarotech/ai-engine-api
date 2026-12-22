const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Product Repository
 * Handles the 'products', 'vendors' and 'offers' tables
 */

// Offers are ordered by price, then availability (in stock first), then Vendor name for stability.
const OFFERS_ORDER = `o.price ASC,
  CASE o.availability WHEN 'in_stock' THEN 0 WHEN 'preorder' THEN 1 ELSE 2 END ASC,
  v.name ASC`;

/**
 * Find or create a Product by its normalized model name
 * @param {{name: string, normalizedName: string, slug: string, categoryId?: ?number, brandId?: ?number, productTypeId?: ?number}} data
 * @returns {Promise<Object>} Product row
 */
async function upsert({ name, normalizedName, slug, categoryId = null, brandId = null, productTypeId = null }) {
  try {
    const result = await pool.query(
      `INSERT INTO products (name, normalized_name, slug, category_id, brand_id, product_type_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (normalized_name) DO UPDATE SET
         updated_at = NOW(),
         category_id = COALESCE(EXCLUDED.category_id, products.category_id),
         brand_id = COALESCE(EXCLUDED.brand_id, products.brand_id),
         product_type_id = COALESCE(EXCLUDED.product_type_id, products.product_type_id)
       RETURNING *`,
      [name, normalizedName, slug, categoryId, brandId, productTypeId],
    );
    return result.rows[0];
  } catch (error) {
    logger.error("Failed to upsert product", { error: error.message, name });
    throw new DatabaseError("Failed to upsert product", error);
  }
}

async function findBySlug(slug) {
  try {
    const result = await pool.query(
      `SELECT p.*,
              b.slug AS brand_slug, b.name AS brand_name,
              c.slug AS category_slug, c.name AS category_name,
              t.slug AS type_slug, t.name AS type_name
       FROM products p
       LEFT JOIN brands b ON b.id = p.brand_id
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN product_types t ON t.id = p.product_type_id
       WHERE p.slug = $1`,
      [slug],
    );
    return result.rows[0] || null;
  } catch (error) {
    logger.error("Failed to find product", { error: error.message, slug });
    throw new DatabaseError("Failed to find product", error);
  }
}

/**
 * Replace a Product's Offers with a freshly checked set
 * @param {number} productId
 * @param {Array<{vendor, price, currency, availability, url}>} offers - one per Vendor
 */
async function replaceOffers(productId, offers) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM offers WHERE product_id = $1", [productId]);
    for (const offer of offers) {
      const vendor = await client.query(
        `INSERT INTO vendors (name) VALUES ($1)
         ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [offer.vendor],
      );
      await client.query(
        `INSERT INTO offers (product_id, vendor_id, price, currency, availability, url, last_checked_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
        [productId, vendor.rows[0].id, offer.price, offer.currency, offer.availability, offer.url],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    logger.error("Failed to replace offers", { error: error.message, productId });
    throw new DatabaseError("Failed to replace offers", error);
  } finally {
    client.release();
  }
}

/**
 * List a Product's Offers ordered by price, then availability
 * @param {number} productId
 * @returns {Promise<Array>} rows with vendor name
 */
async function findOffers(productId) {
  try {
    const result = await pool.query(
      `SELECT v.name AS vendor, o.price::float AS price, o.currency, o.availability,
              o.url, o.is_affiliate, o.last_checked_at
       FROM offers o JOIN vendors v ON v.id = o.vendor_id
       WHERE o.product_id = $1
       ORDER BY ${OFFERS_ORDER}`,
      [productId],
    );
    return result.rows;
  } catch (error) {
    logger.error("Failed to find offers", { error: error.message, productId });
    throw new DatabaseError("Failed to find offers", error);
  }
}

module.exports = { upsert, findBySlug, replaceOffers, findOffers };
