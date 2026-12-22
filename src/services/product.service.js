const productRepository = require("../repositories/product.repository");
const shoppingProvider = require("../providers/shopping.provider");
const { normalizeModelName } = require("../providers/shopping.normalize");
const classificationService = require("./classification.service");
const { generateSlug } = require("../utils/slug");
const { NotFoundError } = require("../utils/errors");
const logger = require("../utils/logger");

/**
 * Product Service
 * Resolves the Products named in a Research Report and their Offers
 */

const AVAILABILITY_RANK = { in_stock: 0, preorder: 1, out_of_stock: 2 };

function formatOffer(row) {
  return {
    vendor: row.vendor,
    price: row.price,
    currency: row.currency,
    availability: row.availability,
    url: row.url,
    isAffiliate: row.is_affiliate,
    lastCheckedAt: new Date(row.last_checked_at).toISOString(),
  };
}

async function resolveProduct(rec, queryText) {
  return productRepository.upsert({
    name: rec.name,
    normalizedName: normalizeModelName(rec.name),
    slug: generateSlug(rec.name),
    ...(await classificationService.classify(rec, queryText)),
  });
}

async function formatProduct(product, extra = {}) {
  const offers = await productRepository.findOffers(product.id);
  return { slug: product.slug, name: product.name, ...extra, offers: offers.map(formatOffer) };
}

/**
 * Fetch fresh Offers for a Product. Basic exact matching: the aggregator title must
 * normalize to the same model name. One Offer (the cheapest) per Vendor.
 */
async function refreshOffers(product) {
  let found = [];
  try {
    found = await shoppingProvider.searchOffers(product.name);
  } catch (error) {
    // Keep the previous Offers rather than wiping them on an outage.
    logger.warn("Offers lookup failed", { product: product.slug, error: error.message });
    return;
  }

  const cheapestByVendor = new Map();
  for (const offer of found) {
    if (normalizeModelName(offer.title) !== product.normalized_name) continue;
    const current = cheapestByVendor.get(offer.vendor);
    const better =
      !current ||
      offer.price < current.price ||
      (offer.price === current.price &&
        AVAILABILITY_RANK[offer.availability] < AVAILABILITY_RANK[current.availability]);
    if (better) cheapestByVendor.set(offer.vendor, offer);
  }
  await productRepository.replaceOffers(product.id, [...cheapestByVendor.values()]);
}

function recommendationExtra(rec) {
  return { summary: rec.summary, score: rec.score };
}

/**
 * After a fresh analysis: resolve each recommended Product, fetch and store its Offers.
 * @returns {Promise<Array>} Products with Offers
 */
async function resolveProductsWithOffers(recommendations = [], queryText = "") {
  return Promise.all(
    recommendations.map(async (rec) => {
      const product = await resolveProduct(rec, queryText);
      await refreshOffers(product);
      return formatProduct(product, recommendationExtra(rec));
    }),
  );
}

/**
 * For a cached report: the Products with their stored Offers (no aggregator call).
 */
async function getProductsForRecommendations(recommendations = [], queryText = "") {
  return Promise.all(
    recommendations.map(async (rec) => {
      const product = await resolveProduct(rec, queryText);
      return formatProduct(product, recommendationExtra(rec));
    }),
  );
}

async function getProductBySlug(slug) {
  const product = await productRepository.findBySlug(slug);
  if (!product) throw new NotFoundError("Product not found");
  const extra = {
    brand: product.brand_slug ? { slug: product.brand_slug, name: product.brand_name } : null,
    category: product.category_slug ? { slug: product.category_slug, name: product.category_name } : null,
    productType: product.type_slug ? { slug: product.type_slug, name: product.type_name } : null,
  };
  return formatProduct(product, extra);
}

module.exports = { resolveProductsWithOffers, getProductsForRecommendations, getProductBySlug };
