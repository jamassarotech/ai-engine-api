const productRepository = require("../repositories/product.repository");
const config = require("../config");
const openaiProvider = require("../providers/openai.provider");
const shoppingProvider = require("../providers/shopping.provider");
const { normalizeModelName, cleanIdentifier } = require("../providers/shopping.normalize");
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

async function resolveProduct(name) {
  return productRepository.upsert({
    name,
    normalizedName: normalizeModelName(name),
    slug: generateSlug(name),
  });
}

async function formatProduct(product, extra = {}) {
  const offers = await productRepository.findOffers(product.id);
  return {
    slug: product.slug,
    name: product.name,
    modelNumber: product.model_number,
    gtin: product.gtin,
    ...extra,
    offers: offers.map(formatOffer),
  };
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/** True when every word of the Product name appears in the listing title. */
function titleMentionsProduct(product, listing) {
  const title = new Set(normalizeModelName(listing.title).split(" "));
  return product.normalized_name.split(" ").every((word) => title.has(word));
}

/**
 * A Product learns its model number / GTIN from the listings that carry identifiers and
 * whose title mentions it. Identifiers already stored are never replaced.
 */
async function learnIdentifiers(product, listings) {
  if (product.model_number && product.gtin) return product;
  const anchors = listings.filter((l) => (l.modelNumber || l.gtin) && titleMentionsProduct(product, l));
  const modelNumber = product.model_number ? null : mostCommon(anchors.map((l) => cleanIdentifier(l.modelNumber)).filter(Boolean));
  const gtin = product.gtin ? null : mostCommon(anchors.map((l) => cleanIdentifier(l.gtin)).filter(Boolean));
  if (!modelNumber && !gtin) return product;
  return productRepository.setIdentifiers(product.id, { modelNumber, gtin });
}

/**
 * Identifier verdict for a listing: "match", "mismatch", or "unknown" when the listing and
 * the Product share no identifier type. GTIN is checked first, then model number.
 */
function matchByIdentifier(product, listing) {
  const gtin = cleanIdentifier(listing.gtin);
  const model = cleanIdentifier(listing.modelNumber);
  if (gtin && product.gtin) return gtin === product.gtin ? "match" : "mismatch";
  if (model && product.model_number) return model === product.model_number ? "match" : "mismatch";
  return "unknown";
}

/**
 * Ask the agent about listings that identifiers could not settle.
 * @returns {Promise<Array<{listing, confidence: number|null, reason: string}>>} verdict per listing
 */
async function proposeMatches(product, listings, hooks = {}) {
  let proposals = null;
  try {
    proposals = await openaiProvider.matchListings(
      { name: product.name, modelNumber: product.model_number },
      listings,
      { onUsage: hooks.onUsage },
    );
  } catch (error) {
    logger.warn("Match proposal failed", { product: product.slug, error: error.message });
    if (hooks.onFailure) hooks.onFailure({ tool: "match_listings", product: product.slug, error: error.message });
  }
  return listings.map((listing, index) => {
    if (!proposals) return { listing, confidence: null, reason: "agent_unavailable" };
    const proposal = proposals.find((p) => p.index === index);
    return { listing, confidence: proposal ? proposal.confidence : null, reason: "low_confidence" };
  });
}

/**
 * Fetch fresh Offers for a Product. Listings are matched to the Product by model number or
 * GTIN first; listings with neither are accepted only when the agent's confidence reaches
 * the configured threshold. Uncertain listings are left out and recorded for review.
 * One Offer (the cheapest) per Vendor.
 * @param {Object} [hooks] - `onUsage(usage)` receives the AI spend of the matching call;
 *   `onFailure(failure)` is told when the aggregator or the matching call failed
 * @returns {Promise<Object>} the Product row, with any identifiers just learned
 */
async function refreshOffers(initialProduct, hooks = {}) {
  let found = [];
  try {
    found = await shoppingProvider.searchOffers(initialProduct.name);
  } catch (error) {
    // Keep the previous Offers rather than wiping them on an outage.
    logger.warn("Offers lookup failed", { product: initialProduct.slug, error: error.message });
    if (hooks.onFailure) hooks.onFailure({ tool: "shopping_aggregator", product: initialProduct.slug, error: error.message });
    return initialProduct;
  }

  const product = await learnIdentifiers(initialProduct, found);
  const accepted = [];
  const undecided = [];
  for (const listing of found) {
    const verdict = matchByIdentifier(product, listing);
    if (verdict === "match") accepted.push(listing);
    else if (verdict === "unknown") undecided.push(listing);
  }

  const uncertain = [];
  if (undecided.length > 0) {
    const threshold = config.matchConfidenceThreshold;
    for (const verdict of await proposeMatches(product, undecided, hooks)) {
      if (verdict.confidence !== null && verdict.confidence >= threshold) {
        accepted.push(verdict.listing);
      } else {
        uncertain.push({ ...verdict.listing, confidence: verdict.confidence, reason: verdict.reason });
      }
    }
  }

  const cheapestByVendor = new Map();
  for (const offer of accepted) {
    const current = cheapestByVendor.get(offer.vendor);
    const better =
      !current ||
      offer.price < current.price ||
      (offer.price === current.price &&
        AVAILABILITY_RANK[offer.availability] < AVAILABILITY_RANK[current.availability]);
    if (better) cheapestByVendor.set(offer.vendor, offer);
  }
  await productRepository.replaceOffers(product.id, [...cheapestByVendor.values()]);
  await productRepository.replaceUncertainMatches(product.id, uncertain);
  return product;
}

function recommendationExtra(rec) {
  return { summary: rec.summary, score: rec.score };
}

/**
 * After a fresh analysis: resolve each recommended Product, fetch and store its Offers.
 * @returns {Promise<Array>} Products with Offers
 */
async function resolveProductsWithOffers(recommendations = [], hooks = {}) {
  return Promise.all(
    recommendations.map(async (rec) => {
      const refreshed = await lookupOffers(rec.name, hooks);
      return formatProduct(refreshed, recommendationExtra(rec));
    }),
  );
}

/**
 * Resolve a Product by name and refresh its Offers. Within one search (`hooks.refreshed`, a Map
 * shared by the caller) a Product's Offers are fetched once, however often it is asked for.
 * @returns {Promise<Object>} the refreshed Product row
 */
function lookupOffers(name, hooks = {}) {
  const run = async () => refreshOffers(await resolveProduct(name), hooks);
  if (!hooks.refreshed) return run();
  const key = normalizeModelName(name);
  if (!hooks.refreshed.has(key)) hooks.refreshed.set(key, run());
  return hooks.refreshed.get(key);
}

/** A Product by name (created if new) with the Offers already stored; no aggregator call. */
async function findProductByName(name) {
  return formatProduct(await resolveProduct(name));
}

/** A Product row with its Offers, in the API shape. */
async function describeProduct(product) {
  return formatProduct(product);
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

module.exports = { resolveProductsWithOffers, lookupOffers, findProductByName, describeProduct, getProductsForRecommendations, getProductBySlug };
