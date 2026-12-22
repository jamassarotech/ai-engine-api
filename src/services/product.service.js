const productRepository = require("../repositories/product.repository");
const shoppingProvider = require("../providers/shopping.provider");
const { normalizeModelName } = require("../providers/shopping.normalize");
const { generateSlug } = require("../utils/slug");
const { NotFoundError } = require("../utils/errors");
const logger = require("../utils/logger");
const clock = require("../utils/clock");
const config = require("../config");

/**
 * Product Service
 * Resolves the Products named in a Research Report and their Offers
 */

const AVAILABILITY_RANK = { in_stock: 0, preorder: 1, out_of_stock: 2 };

const HOUR_MS = 3600 * 1000;

function formatOffer(row) {
  const lastChecked = new Date(row.last_checked_at);
  return {
    vendor: row.vendor,
    price: row.price,
    currency: row.currency,
    availability: row.availability,
    url: row.url,
    isAffiliate: row.is_affiliate,
    lastCheckedAt: lastChecked.toISOString(),
    // Offers older than 24 hours must never be presented as current
    isStale: clock.now().getTime() - lastChecked.getTime() > config.offerStaleAfterHours * HOUR_MS,
  };
}

async function resolveProduct(name) {
  return productRepository.upsert({
    name,
    normalizedName: normalizeModelName(name),
    slug: generateSlug(name),
  });
}

async function formatProduct(product, extra = {}) {
  await productRepository.markViewed(product.id, clock.now());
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
    return false;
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
  await productRepository.replaceOffers(product.id, [...cheapestByVendor.values()], clock.now());
  return true;
}

/**
 * Background job: re-check the Offers of Products viewed within the viewed window.
 * Triggered by the in-process timer (server.js) or POST /api/admin/refresh-offers.
 * One Product failing never stops the run.
 * @returns {Promise<{considered: number, refreshed: number, failed: number}>}
 */
async function refreshViewedProducts() {
  const viewedSince = new Date(clock.now().getTime() - config.offerRefreshViewWindowHours * HOUR_MS);
  const products = await productRepository.findRefreshable(viewedSince, config.offerRefreshMaxProducts);
  let refreshed = 0;
  let failed = 0;
  for (const product of products) {
    try {
      if (await refreshOffers(product)) refreshed += 1;
      else failed += 1;
    } catch (error) {
      failed += 1;
      logger.error("Offer refresh failed", { product: product.slug, error: error.message });
    }
  }
  logger.info("Offer refresh run finished", { considered: products.length, refreshed, failed });
  return { considered: products.length, refreshed, failed };
}

async function getPriceHistory(slug) {
  const product = await productRepository.findBySlug(slug);
  if (!product) throw new NotFoundError("Product not found");
  const rows = await productRepository.findPriceHistory(product.id);
  return {
    slug: product.slug,
    name: product.name,
    points: rows.map((r) => ({
      vendor: r.vendor,
      price: r.price,
      currency: r.currency,
      availability: r.availability,
      checkedAt: new Date(r.checked_at).toISOString(),
    })),
  };
}

function recommendationExtra(rec) {
  return { summary: rec.summary, score: rec.score };
}

/**
 * After a fresh analysis: resolve each recommended Product, fetch and store its Offers.
 * @returns {Promise<Array>} Products with Offers
 */
async function resolveProductsWithOffers(recommendations = []) {
  return Promise.all(
    recommendations.map(async (rec) => {
      const product = await resolveProduct(rec.name);
      await refreshOffers(product);
      return formatProduct(product, recommendationExtra(rec));
    }),
  );
}

/**
 * For a cached report: the Products with their stored Offers (no aggregator call).
 */
async function getProductsForRecommendations(recommendations = []) {
  return Promise.all(
    recommendations.map(async (rec) => {
      const product = await resolveProduct(rec.name);
      return formatProduct(product, recommendationExtra(rec));
    }),
  );
}

async function getProductBySlug(slug) {
  const product = await productRepository.findBySlug(slug);
  if (!product) throw new NotFoundError("Product not found");
  return formatProduct(product);
}

module.exports = {
  resolveProductsWithOffers,
  getProductsForRecommendations,
  getProductBySlug,
  refreshViewedProducts,
  getPriceHistory,
};
