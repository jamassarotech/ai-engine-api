const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");
const { reportRecommends } = require("./report-match");

/**
 * Product Repository
 * Handles the 'products', 'vendors' and 'offers' tables
 */

// Offers are ordered in stock first, then pre-order, then out of stock; each group by price,
// then Vendor name for stability. So the first Offer is the best one a shopper can actually buy.
const OFFERS_ORDER = `CASE o.availability WHEN 'in_stock' THEN 0 WHEN 'preorder' THEN 1 ELSE 2 END ASC,
  o.price ASC,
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
 * @param {Date} checkedAt - time of this check; also becomes a price-history point per Offer
 */
async function replaceOffers(productId, offers, checkedAt) {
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
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [productId, vendor.rows[0].id, offer.price, offer.currency, offer.availability, offer.url, checkedAt],
      );
      await client.query(
        `INSERT INTO price_history (product_id, vendor_id, price, currency, availability, checked_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [productId, vendor.rows[0].id, offer.price, offer.currency, offer.availability, checkedAt],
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
              o.url, o.last_checked_at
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

/**
 * Record that a Product was viewed (makes it eligible for background refresh)
 */
async function markViewed(productId, at) {
  try {
    await pool.query("UPDATE products SET last_viewed_at = $2 WHERE id = $1", [productId, at]);
  } catch (error) {
    logger.error("Failed to mark product viewed", { error: error.message, productId });
    throw new DatabaseError("Failed to mark product viewed", error);
  }
}

/**
 * Products viewed since `viewedSince`, plus every tracked Product, the least recently checked first
 * @returns {Promise<Array>} Product rows
 */
async function findRefreshable(viewedSince, limit) {
  try {
    const result = await pool.query(
      `SELECT p.*
       FROM products p
       WHERE p.last_viewed_at >= $1
          OR EXISTS (SELECT 1 FROM tracked_products t WHERE t.product_id = p.id)
       ORDER BY (SELECT MIN(o.last_checked_at) FROM offers o WHERE o.product_id = p.id) ASC NULLS FIRST, p.id ASC
       LIMIT $2`,
      [viewedSince, limit],
    );
    return result.rows;
  } catch (error) {
    logger.error("Failed to find refreshable products", { error: error.message });
    throw new DatabaseError("Failed to find refreshable products", error);
  }
}

/**
 * Price history for a Product, oldest first
 */
async function findPriceHistory(productId) {
  try {
    const result = await pool.query(
      `SELECT v.name AS vendor, h.price::float AS price, h.currency, h.availability, h.checked_at
       FROM price_history h JOIN vendors v ON v.id = h.vendor_id
       WHERE h.product_id = $1
       ORDER BY h.checked_at ASC, h.id ASC`,
      [productId],
    );
    return result.rows;
  } catch (error) {
    logger.error("Failed to find price history", { error: error.message, productId });
    throw new DatabaseError("Failed to find price history", error);
  }
}


/**
 * Evidence from the latest Research Report that recommends a Product (by name)
 * @returns {Promise<?{confidence: string, pros: Array, cons: Array}>}
 */
async function findReportEvidence(name) {
  try {
    const result = await pool.query(
      `SELECT r.confidence, r.pros_json AS pros, r.cons_json AS cons
       FROM query_results r
       JOIN queries q ON q.id = r.query_id
       WHERE ${reportRecommends(1)}
       ORDER BY r.generated_at DESC, r.id DESC
       LIMIT 1`,
      [name],
    );
    return result.rows[0] || null;
  } catch (error) {
    logger.error("Failed to find report evidence", { error: error.message, name });
    throw new DatabaseError("Failed to find report evidence", error);
  }
}

/**
 * Store the identifiers (model number, GTIN) learned for a Product
 */
async function setIdentifiers(productId, { modelNumber, gtin }) {
  try {
    const result = await pool.query(
      `UPDATE products SET model_number = COALESCE($2, model_number), gtin = COALESCE($3, gtin),
              updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [productId, modelNumber || null, gtin || null],
    );
    return result.rows[0];
  } catch (error) {
    logger.error("Failed to set product identifiers", { error: error.message, productId });
    throw new DatabaseError("Failed to set product identifiers", error);
  }
}

/**
 * Store the images and specifications learned for a Product. An empty list never replaces stored data.
 * @param {number} productId
 * @param {{images: string[], specs: Array<{label, value}>}} media
 */
async function setMedia(productId, { images, specs }) {
  try {
    await pool.query(
      `UPDATE products SET
         images_json = CASE WHEN $2::jsonb = '[]'::jsonb THEN images_json ELSE $2::jsonb END,
         specs_json = CASE WHEN $3::jsonb = '[]'::jsonb THEN specs_json ELSE $3::jsonb END
       WHERE id = $1`,
      [productId, JSON.stringify(images), JSON.stringify(specs)],
    );
  } catch (error) {
    logger.error("Failed to set product media", { error: error.message, productId });
    throw new DatabaseError("Failed to set product media", error);
  }
}

/**
 * Replace a Product's uncertain matches with the ones from the latest check
 * @param {number} productId
 * @param {Array<{vendor, title, url, price, currency, confidence, reason}>} matches
 */
async function replaceUncertainMatches(productId, matches) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM uncertain_matches WHERE product_id = $1", [productId]);
    for (const m of matches) {
      await client.query(
        `INSERT INTO uncertain_matches (product_id, vendor, title, url, price, currency, confidence, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (product_id, vendor, url) DO NOTHING`,
        [productId, m.vendor, m.title, m.url, m.price, m.currency, m.confidence, m.reason],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    logger.error("Failed to record uncertain matches", { error: error.message, productId });
    throw new DatabaseError("Failed to record uncertain matches", error);
  } finally {
    client.release();
  }
}

async function findUncertainMatches(limit = 100) {
  try {
    const result = await pool.query(
      `SELECT p.slug AS product, u.vendor, u.title, u.url, u.price::float AS price, u.currency,
              u.confidence::float AS confidence, u.reason, u.updated_at AS "recordedAt"
       FROM uncertain_matches u JOIN products p ON p.id = u.product_id
       ORDER BY u.updated_at DESC, u.id DESC
       LIMIT $1`,
      [limit],
    );
    return result.rows;
  } catch (error) {
    logger.error("Failed to find uncertain matches", { error: error.message });
    throw new DatabaseError("Failed to find uncertain matches", error);
  }
}

module.exports = {
  upsert,
  findBySlug,
  replaceOffers,
  findOffers,
  markViewed,
  findRefreshable,
  findPriceHistory,
  findReportEvidence,
  setIdentifiers,
  setMedia,
  replaceUncertainMatches,
  findUncertainMatches,
};
