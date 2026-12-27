const productRepository = require("../repositories/product.repository");
const config = require("../config");
const openaiProvider = require("../providers/openai.provider");
const shoppingProvider = require("../providers/shopping.provider");
const { normalizeModelName, cleanIdentifier } = require("../providers/shopping.normalize");
const trackingService = require("./tracking.service");
const costMonitorService = require("./cost-monitor.service");
const jobRunService = require("./job-run.service");
const { createSpendTracker } = require("../utils/spend-tracker");
const { JOBS } = require("../utils/constants");
const dealScoreService = require("./deal-score.service");
const classificationService = require("./classification.service");
const productRelatedService = require("./product-related.service");
const { generateSlug } = require("../utils/slug");
const { NotFoundError } = require("../utils/errors");
const mediaService = require("./product-media.service");
const productViewService = require("./product-view.service");
const logger = require("../utils/logger");
const clock = require("../utils/clock");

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
    // Per-Vendor configuration. Offer order is decided in the repository from price and
    // availability only; commission is deliberately never read there.
    isAffiliate: Object.prototype.hasOwnProperty.call(config.affiliateVendors, row.vendor),
    lastCheckedAt: lastChecked.toISOString(),
    // Offers older than 24 hours must never be presented as current
    isStale: clock.now().getTime() - lastChecked.getTime() > config.offerStaleAfterHours * HOUR_MS,
  };
}

async function resolveProduct(pick, queryText) {
  return productRepository.upsert({
    name: pick.name,
    normalizedName: normalizeModelName(pick.name),
    slug: generateSlug(pick.name),
    ...(await classificationService.classify(pick, queryText)),
  });
}

/**
 * @param {Object} product - Product row
 * @param {Object} extra - fields merged into the response
 * @param {?{confidence, pros, cons}} [evidence] - the report being shown; defaults to the latest report recommending the Product
 */
async function formatProduct(product, extra = {}, evidence) {
  await productRepository.markViewed(product.id, clock.now());
  const offers = await productRepository.findOffers(product.id);
  const history = await productRepository.findPriceHistory(product.id);
  const reportEvidence =
    evidence === undefined ? await productRepository.findReportEvidence(product.name) : evidence;
  return {
    slug: product.slug,
    name: product.name,
    modelNumber: product.model_number,
    gtin: product.gtin,
    ...extra,
    offers: offers.map(formatOffer),
    dealScore: dealScoreService.compute({ offers, history, evidence: reportEvidence, now: clock.now() }),
  };
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/** True when every word of the Product name appears in the offer title. */
function titleMentionsProduct(product, offer) {
  const title = new Set(normalizeModelName(offer.title).split(" "));
  return product.normalized_name.split(" ").every((word) => title.has(word));
}

/**
 * A Product learns its model number / GTIN from the offers that carry identifiers and
 * whose title mentions it. Identifiers already stored are never replaced.
 */
async function learnIdentifiers(product, offers) {
  if (product.model_number && product.gtin) return product;
  const anchors = offers.filter((l) => (l.modelNumber || l.gtin) && titleMentionsProduct(product, l));
  const modelNumber = product.model_number ? null : mostCommon(anchors.map((l) => cleanIdentifier(l.modelNumber)).filter(Boolean));
  const gtin = product.gtin ? null : mostCommon(anchors.map((l) => cleanIdentifier(l.gtin)).filter(Boolean));
  if (!modelNumber && !gtin) return product;
  return productRepository.setIdentifiers(product.id, { modelNumber, gtin });
}

/**
 * Identifier verdict for a offer: "match", "mismatch", or "unknown" when the offer and
 * the Product share no identifier type. GTIN is checked first, then model number.
 */
function matchByIdentifier(product, offer) {
  const gtin = cleanIdentifier(offer.gtin);
  const model = cleanIdentifier(offer.modelNumber);
  if (gtin && product.gtin) return gtin === product.gtin ? "match" : "mismatch";
  if (model && product.model_number) return model === product.model_number ? "match" : "mismatch";
  return "unknown";
}

/**
 * Ask the agent about offers that identifiers could not settle.
 * @returns {Promise<Array<{offer, confidence: number|null, reason: string}>>} verdict per offer
 */
async function proposeMatches(product, offers, hooks = {}) {
  let proposals = null;
  // A spend limit (per-search cap, daily or monthly budget) leaves the Offers undecided, not guessed.
  if (hooks.canSpend && !(await hooks.canSpend())) {
    return offers.map((offer) => ({ offer, confidence: null, reason: "spend_limit" }));
  }
  try {
    proposals = await openaiProvider.matchOffers(
      { name: product.name, modelNumber: product.model_number },
      offers,
      { onUsage: hooks.onUsage },
    );
  } catch (error) {
    logger.warn("Match proposal failed", { product: product.slug, error: error.message });
    if (hooks.onFailure) hooks.onFailure({ tool: "match_offers", product: product.slug, error: error.message });
  }
  return offers.map((offer, index) => {
    if (!proposals) return { offer, confidence: null, reason: "agent_unavailable" };
    const proposal = proposals.find((p) => p.index === index);
    return { offer, confidence: proposal ? proposal.confidence : null, reason: "low_confidence" };
  });
}

/**
 * Fetch fresh Offers for a Product. Offers are matched to the Product by model number or
 * GTIN first; offers with neither are accepted only when the agent's confidence reaches
 * the configured threshold. Uncertain offers are left out and recorded for review.
 * One Offer (the cheapest) per Vendor.
 * @param {Object} [hooks] - `onUsage(usage)` receives the AI spend of the matching call;
 *   `canSpend()` is asked before every matching call: false skips it and leaves those Offers out;
 *   `onFailure(failure)` is told when the aggregator or the matching call failed
 * @returns {Promise<Object>} the Product row, with any identifiers just learned
 */
async function checkOffers(initialProduct, hooks = {}) {
  let found = [];
  try {
    found = await shoppingProvider.searchOffers(initialProduct.name);
  } catch (error) {
    // Keep the previous Offers rather than wiping them on an outage.
    logger.warn("Offers lookup failed", { product: initialProduct.slug, error: error.message });
    if (hooks.onFailure) hooks.onFailure({ tool: "shopping_aggregator", product: initialProduct.slug, error: error.message });
    return { product: initialProduct, ok: false };
  }

  // An empty answer (no API key, or nothing listed) says nothing about the stored Offers:
  // keep them, add no price history, and don't count it as a refresh.
  if (found.length === 0) {
    logger.warn("Offers lookup returned nothing, keeping stored Offers", { product: initialProduct.slug });
    return { product: initialProduct, ok: false };
  }

  const product = await learnIdentifiers(initialProduct, found);
  const accepted = [];
  const undecided = [];
  for (const offer of found) {
    const verdict = matchByIdentifier(product, offer);
    if (verdict === "match") accepted.push(offer);
    else if (verdict === "unknown") undecided.push(offer);
  }

  const uncertain = [];
  if (undecided.length > 0) {
    const threshold = config.matchConfidenceThreshold;
    for (const verdict of await proposeMatches(product, undecided, hooks)) {
      if (verdict.confidence !== null && verdict.confidence >= threshold) {
        accepted.push(verdict.offer);
      } else {
        uncertain.push({ ...verdict.offer, confidence: verdict.confidence, reason: verdict.reason });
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
  // New data adds to what is stored; a partial or empty result never shrinks it
  await productRepository.setMedia(product.id, {
    images: mediaService.mergeImages(product.images_json, mediaService.collectImages(accepted)),
    specs: mediaService.mergeSpecs(product.specs_json, mediaService.collectSpecs(accepted)),
  });
  await productRepository.replaceOffers(product.id, [...cheapestByVendor.values()], clock.now());
  await productRepository.replaceUncertainMatches(product.id, uncertain);
  try {
    await trackingService.afterOfferCheck(product, await productRepository.findOffers(product.id));
  } catch (error) {
    logger.error("Price alert processing failed", { product: product.slug, error: error.message });
  }
  return { product, ok: true };
}

/** Check Offers and return the Product row (with any identifiers just learned). */
async function refreshOffers(product, hooks = {}) {
  return (await checkOffers(product, hooks)).product;
}

/**
 * Background job: re-check the Offers of Products viewed within the viewed window.
 * Triggered by the in-process timer (server.js) or POST /api/admin/refresh-offers.
 * One Product failing never stops the run. The AI spend of the matching calls is written to
 * search_logs as "offers:refresh"; the daily and monthly budgets are respected (matching is
 * skipped once one is used up, `budgetExhausted` says so). Every run is recorded in job_runs.
 * @returns {Promise<{considered: number, refreshed: number, failed: number, budgetExhausted: boolean, status: string}>}
 */
function refreshViewedProducts() {
  return jobRunService.recordRun(JOBS.OFFER_REFRESH, runOfferRefresh);
}

async function runOfferRefresh() {
  const viewedSince = new Date(clock.now().getTime() - config.offerRefreshViewWindowHours * HOUR_MS);
  const products = await productRepository.findRefreshable(viewedSince, config.offerRefreshMaxProducts);
  const spend = createSpendTracker();
  const startedAt = Date.now();
  let budgetExhausted = false;
  let lastError = null;
  const hooks = {
    onUsage: (usage) => spend.add(usage),
    canSpend: async () => {
      const ok = (await costMonitorService.authorizeRequest(spend.cost)).authorized;
      if (!ok) budgetExhausted = true;
      return ok;
    },
  };
  let refreshed = 0;
  let failed = 0;
  try {
    for (const product of products) {
      try {
        if ((await checkOffers(product, hooks)).ok) refreshed += 1;
        else failed += 1;
      } catch (error) {
        failed += 1;
        lastError = error.message;
        logger.error("Offer refresh failed", { product: product.slug, error: error.message });
      }
    }
  } finally {
    await costMonitorService.recordBackgroundSpend("offers:refresh", spend, {
      latencyMs: Date.now() - startedAt,
      errorMessage: lastError,
    });
  }
  logger.info("Offer refresh run finished", { considered: products.length, refreshed, failed });
  const status = failed === 0 && !budgetExhausted ? "ok" : refreshed === 0 && failed > 0 ? "failed" : "partial";
  return { considered: products.length, refreshed, failed, budgetExhausted, aiCostUSD: spend.cost, status, ...(lastError && { error: lastError }) };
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

function productPickExtra(pick) {
  return { summary: pick.summary, score: pick.score };
}

/**
 * After a fresh analysis: resolve each recommended Product, fetch and store its Offers.
 * @returns {Promise<Array>} Products with Offers
 */
async function resolveProductsWithOffers(picks = [], queryText = "", hooks = {}) {
  return Promise.all(
    picks.map(async (pick) => {
      const refreshed = await lookupOffers(pick, queryText, hooks);
      return formatProduct(refreshed, productPickExtra(pick), hooks.evidence);
    }),
  );
}

/**
 * Resolve a Product and refresh its Offers. Within one search (`hooks.refreshed`, a Map shared
 * by the caller) a Product's Offers are fetched once, however often it is asked for.
 * @returns {Promise<Object>} the refreshed Product row
 */
async function lookupOffers(pick, queryText = "", hooks = {}) {
  const product = await resolveProduct(pick, queryText);
  if (!hooks.refreshed) return refreshOffers(product, hooks);
  if (!hooks.refreshed.has(product.slug)) hooks.refreshed.set(product.slug, refreshOffers(product, hooks));
  return hooks.refreshed.get(product.slug);
}

/** A Product by name (created if new) with the Offers already stored; no aggregator call. */
async function findProductByName(pick, queryText = "") {
  return formatProduct(await resolveProduct(pick, queryText));
}

/** A Product row with its Offers, in the API shape. */
async function describeProduct(product) {
  return formatProduct(product);
}

/**
 * For a cached report: the Products with their stored Offers (no aggregator call).
 */
async function getProductsForReport(picks = [], queryText = "", evidence = null) {
  return Promise.all(
    picks.map(async (pick) => {
      const product = await resolveProduct(pick, queryText);
      return formatProduct(product, productPickExtra(pick), evidence);
    }),
  );
}

/**
 * The Product page. This is the only place a Product view is counted.
 * @param {string} slug
 * @param {{ip?: string, userAgent?: string, method?: string}} [visitor] - who asked, for view counting only
 */
async function getProductBySlug(slug, visitor = {}) {
  const product = await productRepository.findBySlug(slug);
  if (!product) throw new NotFoundError("Product not found");
  await productViewService.countView(product, visitor);
  const extra = {
    brand: product.brand_slug ? { slug: product.brand_slug, name: product.brand_name } : null,
    category: product.category_slug ? { slug: product.category_slug, name: product.category_name } : null,
    images: mediaService.presentImages(product.name, product.images_json),
    specs: product.specs_json || [],
    productType: product.type_slug ? { slug: product.type_slug, name: product.type_name } : null,
    related: await productRelatedService.getRelated(product),
  };
  return formatProduct(product, extra);
}

module.exports = {
  resolveProductsWithOffers,
  lookupOffers,
  findProductByName,
  describeProduct,
  getProductsForReport,
  getProductBySlug,
  refreshViewedProducts,
  getPriceHistory,
};
