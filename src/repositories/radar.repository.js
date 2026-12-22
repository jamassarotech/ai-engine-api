const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Radar Repository
 * Handles 'radar_entries'
 */

async function wrap(message, fn) {
  try {
    return await fn();
  } catch (error) {
    logger.error(message, { error: error.message });
    throw new DatabaseError(message, error);
  }
}

const findCategoryId = (slug) =>
  wrap("Failed to find category", async () =>
    (await pool.query("SELECT id FROM categories WHERE slug = $1", [slug])).rows[0]?.id ?? null);

const findBrandId = (slug) =>
  wrap("Failed to find brand", async () =>
    (await pool.query("SELECT id FROM brands WHERE slug = $1", [slug])).rows[0]?.id ?? null);

const sourceUrlExists = (url) =>
  wrap("Failed to look up Radar Entry", async () =>
    (await pool.query("SELECT 1 FROM radar_entries WHERE source_url = $1", [url])).rowCount > 0);

/** @returns {Promise<boolean>} true if a new row was inserted (false: that source URL already exists) */
function insertEntry(e) {
  return wrap("Failed to create Radar Entry", async () => {
    const res = await pool.query(
      `INSERT INTO radar_entries
         (category_id, brand_id, title, summary, quote, source_portal, source_url, published_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'live')
       ON CONFLICT (source_url) DO NOTHING`,
      [e.categoryId, e.brandId, e.title, e.summary, e.quote, e.sourcePortal, e.sourceUrl, e.publishedAt],
    );
    return res.rowCount > 0;
  });
}

/** Live entries, newest first, optionally limited to a Category and/or Brand slug. */
function listLive({ category, brand, limit }) {
  return wrap("Failed to list Radar Entries", async () =>
    (await pool.query(
      `SELECT r.id, r.title, r.summary, r.quote, r.source_portal, r.source_url, r.published_at, r.status,
              c.slug AS category_slug, c.name AS category_name, b.slug AS brand_slug, b.name AS brand_name
         FROM radar_entries r
         JOIN categories c ON c.id = r.category_id
         LEFT JOIN brands b ON b.id = r.brand_id
        WHERE r.status = 'live'
          AND ($1::text IS NULL OR c.slug = $1)
          AND ($2::text IS NULL OR b.slug = $2)
        ORDER BY r.published_at DESC, r.id DESC
        LIMIT $3`,
      [category ?? null, brand ?? null, limit],
    )).rows);
}

module.exports = { findCategoryId, findBrandId, sourceUrlExists, insertEntry, listLive };
