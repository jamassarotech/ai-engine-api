const savedRepository = require("../repositories/saved.repository");
const queryRepository = require("../repositories/query.repository");
const productRepository = require("../repositories/product.repository");
const { NotFoundError, ValidationError } = require("../utils/errors");
const { SAVED_TYPES } = require("../utils/constants");

/**
 * Saved Service
 * A signed-in shopper's saved Research Reports and Products. Callers pass the
 * authenticated user's id; nothing here can reach another shopper's items.
 */

const TYPES = {
  [SAVED_TYPES.REPORT]: (slug) => queryRepository.findBySlug(slug),
  [SAVED_TYPES.PRODUCT]: (slug) => productRepository.findBySlug(slug),
};

function assertType(type) {
  if (!Object.hasOwn(TYPES, type)) {
    throw new ValidationError("type must be 'report' or 'product'");
  }
}

async function resolve(type, slug) {
  assertType(type);
  if (typeof slug !== "string" || !slug) throw new ValidationError("slug is required");
  const target = await TYPES[type](slug);
  if (!target) throw new NotFoundError(type === SAVED_TYPES.REPORT ? "Research Report not found" : "Product not found");
  return target;
}

/** @returns {Promise<{created: boolean}>} */
async function save(userId, type, slug) {
  const target = await resolve(type, slug);
  return { created: await savedRepository.add(userId, type, target.id) };
}

async function unsave(userId, type, slug) {
  const target = await resolve(type, slug);
  if (!(await savedRepository.remove(userId, type, target.id))) {
    throw new NotFoundError("Item is not saved");
  }
}

async function list(userId) {
  const rows = await savedRepository.listForUser(userId);
  return {
    items: rows.map((row) => ({
      type: row.type,
      slug: row.slug,
      title: row.title,
      verdict: row.verdict || null,
      confidence: row.confidence || null,
      sourceCount: row.source_count,
      lastUpdated: row.generated_at ? new Date(row.generated_at).toISOString() : null,
      savedAt: new Date(row.saved_at).toISOString(),
    })),
  };
}

module.exports = { save, unsave, list };
