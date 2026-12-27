const { pool } = require("../db/connection");
const { DatabaseError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Category Repository
 * Handles 'categories', 'brands', 'product_types' and the Products inside a Category
 */

async function wrap(message, fn) {
  try {
    return await fn();
  } catch (error) {
    logger.error(message, { error: error.message });
    throw new DatabaseError(message, error);
  }
}

function listCategories() {
  return wrap("Failed to list categories", async () =>
    (await pool.query("SELECT * FROM categories ORDER BY position, id")).rows);
}

function findCategoryBySlug(slug) {
  return wrap("Failed to find category", async () =>
    (await pool.query("SELECT * FROM categories WHERE slug = $1", [slug])).rows[0] || null);
}

function findProductTypes(categoryId) {
  return wrap("Failed to list product types", async () =>
    (await pool.query(
      "SELECT slug, name FROM product_types WHERE category_id = $1 ORDER BY position, id",
      [categoryId],
    )).rows);
}

function findStarterQuestions(categoryId) {
  return wrap("Failed to list starter questions", async () =>
    (await pool.query(
      "SELECT question FROM category_starter_questions WHERE category_id = $1 ORDER BY position, id",
      [categoryId],
    )).rows.map((r) => r.question));
}

function findBrands(categoryId) {
  return wrap("Failed to list brands", async () =>
    (await pool.query(
      `SELECT b.slug, b.name FROM category_brands cb JOIN brands b ON b.id = cb.brand_id
       WHERE cb.category_id = $1 ORDER BY b.name`,
      [categoryId],
    )).rows);
}

/**
 * Products in a Category, optionally filtered by Brand slug and product type slug
 */
function findProducts(categoryId, { brand, type } = {}) {
  return wrap("Failed to list category products", async () =>
    (await pool.query(
      `SELECT p.slug, p.name, b.slug AS brand_slug, b.name AS brand_name,
              t.slug AS type_slug, t.name AS type_name,
              p.images_json -> 0 #>> '{}' AS image_url,
              o.best_price, o.currency, o.availability, o.store_count, o.checked_at
       FROM products p
       LEFT JOIN brands b ON b.id = p.brand_id
       LEFT JOIN product_types t ON t.id = p.product_type_id
       LEFT JOIN LATERAL (
         -- The best Offer (in stock first, then pre-order, then out of stock; cheapest within a group),
         -- how many Vendors list the Product, and the newest check
         SELECT best.price::float AS best_price, best.currency, best.availability,
                agg.store_count, agg.checked_at
         FROM (
           SELECT price, currency, availability FROM offers WHERE product_id = p.id
           ORDER BY CASE availability WHEN 'in_stock' THEN 0 WHEN 'preorder' THEN 1 ELSE 2 END, price
           LIMIT 1
         ) best,
         (
           SELECT COUNT(*)::int AS store_count, MAX(last_checked_at) AS checked_at
           FROM offers WHERE product_id = p.id
         ) agg
       ) o ON TRUE
       WHERE p.category_id = $1
         AND ($2::text IS NULL OR b.slug = $2)
         AND ($3::text IS NULL OR t.slug = $3)
       ORDER BY p.name`,
      [categoryId, brand || null, type || null],
    )).rows);
}

/** Reference data used to classify a Product */
function findClassificationData() {
  return wrap("Failed to load classification data", async () => {
    const [categories, brands, types, links] = await Promise.all([
      pool.query("SELECT id, slug FROM categories"),
      pool.query("SELECT id, slug, name FROM brands"),
      pool.query("SELECT id, category_id, slug, name FROM product_types ORDER BY id"),
      pool.query("SELECT category_id, brand_id FROM category_brands"),
    ]);
    return { categories: categories.rows, brands: brands.rows, types: types.rows, links: links.rows };
  });
}

module.exports = {
  listCategories, findCategoryBySlug, findProductTypes, findBrands, findStarterQuestions, findProducts, findClassificationData,
};
