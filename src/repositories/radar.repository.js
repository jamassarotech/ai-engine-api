const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");
const { reportRecommends } = require("./report-match");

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
    (await pool.query("SELECT 1 FROM radar_entry_sources WHERE url = $1", [url])).rowCount > 0);

/** @returns {Promise<boolean>} true if a new row was inserted (false: that source URL already exists) */
function insertEntry(e) {
  return wrap("Failed to create Radar Entry", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query(
        `INSERT INTO radar_entries
           (category_id, brand_id, title, summary, quote, source_portal, source_url, published_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'live')
         ON CONFLICT (source_url) DO NOTHING
         RETURNING id`,
        [e.categoryId, e.brandId, e.title, e.summary, e.quote, e.sourcePortal, e.sourceUrl, e.publishedAt],
      );
      if (res.rowCount === 0) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query(
        "INSERT INTO radar_entry_sources (entry_id, portal, url) VALUES ($1, $2, $3) ON CONFLICT (url) DO NOTHING",
        [res.rows[0].id, e.sourcePortal, e.sourceUrl],
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });
}

/** Known Brands of a Category (the Brands offered as its filters), for Brand detection. */
const listCategoryBrands = (categorySlug) =>
  wrap("Failed to list Category Brands", async () =>
    (await pool.query(
      `SELECT b.id, b.slug, b.name
         FROM category_brands cb
         JOIN categories c ON c.id = cb.category_id
         JOIN brands b ON b.id = cb.brand_id
        WHERE c.slug = $1
        ORDER BY b.name`,
      [categorySlug],
    )).rows);

/** Products that could be linked from a Radar Entry of this Category (uncategorised Products too). */
const listLinkableProducts = () =>
  wrap("Failed to list Products", async () =>
    (await pool.query(
      `SELECT p.slug, p.name, c.slug AS category_slug, b.slug AS brand_slug
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN brands b ON b.id = p.brand_id`,
    )).rows);

/** Newest completed Research Reports that recommend a Product (by name). */
const listReportsForProductName = (name, limit = 3) =>
  wrap("Failed to list Research Reports", async () =>
    (await pool.query(
      `SELECT q.slug, COALESCE(NULLIF(r.summary->>'title', ''), q.original_query) AS title
         FROM query_results r
         JOIN queries q ON q.id = r.query_id
        WHERE ${reportRecommends(1)}
        ORDER BY r.generated_at DESC, r.id DESC
        LIMIT $2`,
      [name, limit],
    )).rows);
const ENTRY_COLUMNS = `r.id, r.title, r.summary, r.quote, r.source_portal, r.source_url, r.published_at, r.status,
              c.slug AS category_slug, c.name AS category_name, b.slug AS brand_slug, b.name AS brand_name,
              COALESCE((SELECT json_agg(json_build_object('portal', s.portal, 'url', s.url, 'modelConfirmed', s.model_confirmed) ORDER BY s.id)
                          FROM radar_entry_sources s WHERE s.entry_id = r.id), '[]'::json) AS sources`;
const ENTRY_JOINS = `FROM radar_entries r
         JOIN categories c ON c.id = r.category_id
         LEFT JOIN brands b ON b.id = r.brand_id`;

/**
 * Live entries, newest first, optionally limited to a Category and/or Brand slug.
 * With `includeUnbranded`, a Brand filter also lets entries without a Brand through.
 */
function listLive({ category, brand, limit, includeUnbranded = false }) {
  return wrap("Failed to list Radar Entries", async () =>
    (await pool.query(
      `SELECT ${ENTRY_COLUMNS}
         ${ENTRY_JOINS}
        WHERE r.status = 'live'
          AND ($1::text IS NULL OR c.slug = $1)
          AND ($2::text IS NULL OR b.slug = $2 OR ($4::boolean AND r.brand_id IS NULL))
        ORDER BY r.published_at DESC, r.id DESC
        LIMIT $3`,
      [category ?? null, brand ?? null, limit, includeUnbranded],
    )).rows);
}

/** Entries of a Category published within the window around `publishedAt` (any status), with their sources. */
function findMergeCandidates({ categoryId, publishedAt, windowHours }) {
  return wrap("Failed to find Radar merge candidates", async () =>
    (await pool.query(
      `SELECT r.id, r.title, r.summary,
              COALESCE((SELECT array_agg(s.portal) FROM radar_entry_sources s WHERE s.entry_id = r.id), '{}') AS source_names
         FROM radar_entries r
        WHERE r.category_id = $1
          AND ABS(EXTRACT(EPOCH FROM (r.published_at - $2::timestamptz))) <= $3 * 3600
        ORDER BY r.published_at DESC, r.id DESC`,
      [categoryId, publishedAt, windowHours],
    )).rows);
}

/** @returns {Promise<boolean>} true if the source was added */
function addSource(entryId, sourceName, url, { modelConfirmed = false } = {}) {
  return wrap("Failed to add Radar source", async () =>
    (await pool.query(
      "INSERT INTO radar_entry_sources (entry_id, portal, url, model_confirmed) VALUES ($1, $2, $3, $4) ON CONFLICT (url) DO NOTHING",
      [entryId, sourceName, url, modelConfirmed],
    )).rowCount > 0);
}

const entryExists = async (id) => (await pool.query("SELECT 1 FROM radar_entries WHERE id = $1", [id])).rowCount > 0;

/**
 * Record a report and hide the entry, unless this client already reported it.
 * @returns {Promise<"reported"|"duplicate"|"not_found">}
 */
function report(entryId, clientHash, reason) {
  return wrap("Failed to report Radar Entry", async () => {
    if (!(await entryExists(entryId))) return "not_found";
    const res = await pool.query(
      `INSERT INTO radar_reports (entry_id, client_hash, reason) VALUES ($1, $2, $3)
       ON CONFLICT (entry_id, client_hash) DO NOTHING`,
      [entryId, clientHash, reason],
    );
    if (res.rowCount === 0) {
      // Same client again: no new report. A restored entry is not hidden again by an old reporter.
      return "duplicate";
    }
    await pool.query("UPDATE radar_entries SET status = 'hidden' WHERE id = $1", [entryId]);
    return "reported";
  });
}

/** Hidden entries with their open reports, oldest report first. */
function listReported() {
  return wrap("Failed to list reported Radar Entries", async () => {
    const entries = (await pool.query(
      `SELECT ${ENTRY_COLUMNS}
         ${ENTRY_JOINS}
        WHERE r.status = 'hidden'
          AND EXISTS (SELECT 1 FROM radar_reports p WHERE p.entry_id = r.id AND p.resolved_at IS NULL)
        ORDER BY (SELECT MIN(p.reported_at) FROM radar_reports p WHERE p.entry_id = r.id AND p.resolved_at IS NULL), r.id`,
    )).rows;
    for (const e of entries) {
      e.reports = (await pool.query(
        "SELECT reason, reported_at FROM radar_reports WHERE entry_id = $1 AND resolved_at IS NULL ORDER BY id",
        [e.id],
      )).rows;
    }
    return entries;
  });
}

/** @returns {Promise<boolean>} false if the entry does not exist */
function restore(entryId) {
  return wrap("Failed to restore Radar Entry", async () => {
    if (!(await entryExists(entryId))) return false;
    await pool.query("UPDATE radar_reports SET resolved_at = NOW() WHERE entry_id = $1 AND resolved_at IS NULL", [entryId]);
    await pool.query("UPDATE radar_entries SET status = 'live' WHERE id = $1", [entryId]);
    return true;
  });
}

module.exports = { listCategoryBrands, listLinkableProducts, listReportsForProductName, findCategoryId, findBrandId, sourceUrlExists, insertEntry, listLive, findMergeCandidates, addSource, report, listReported, restore };
