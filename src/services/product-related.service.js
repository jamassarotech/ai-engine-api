const relatedRepository = require("../repositories/related.repository");
const radarRepository = require("../repositories/radar.repository");
const radarService = require("./radar.service");
const { normalizeModelName } = require("../providers/shopping.normalize");
const { createTtlCache } = require("../utils/ttl-cache");

/**
 * Product Related Service
 * What a Product page links to: other Products, Research Reports and Radar Entries
 */

const MAX_PRODUCTS = 6;
const MAX_REPORTS = 3;
const MAX_RADAR_ENTRIES = 3;
// Newest live Radar Entries of the Product's Category considered when looking for ones that name it
const RADAR_SCAN_LIMIT = 200;
const MAX_COMPARED = 20;

const radarCache = createTtlCache();

const presentProduct = (row) => ({
  slug: row.slug,
  name: row.name,
  brand: row.brand_slug ? { slug: row.brand_slug, name: row.brand_name } : null,
  category: row.category_slug ? { slug: row.category_slug, name: row.category_name } : null,
});

/** Products compared with it in a Research Report first, then the rest of its Category (same Brand first). */
async function relatedProducts(product) {
  const comparedNames = await relatedRepository.findComparedNames(product.name, MAX_COMPARED);
  const compared = comparedNames.length
    ? await relatedRepository.findByNormalizedNames(comparedNames.map(normalizeModelName))
    : [];
  const sameCategory = product.category_slug
    ? await relatedRepository.findInCategory(
        product.category_slug,
        product.brand_slug,
        product.slug,
        MAX_PRODUCTS + compared.length + 1, // enough to still fill the list after dropping those already compared
      )
    : [];
  const seen = new Set([product.slug]);
  const picked = [];
  for (const row of [...compared, ...sameCategory]) {
    if (seen.has(row.slug)) continue;
    seen.add(row.slug);
    picked.push(presentProduct(row));
  }
  return picked.slice(0, MAX_PRODUCTS);
}

/** Live Radar Entries of the Product's Category (and Brand, when known) that name it; cached briefly per Product. */
function relatedRadarEntries(product) {
  return radarCache.getOrLoad(product.slug, () => findRadarEntries(product));
}

async function findRadarEntries(product) {
  const live = await radarRepository.listLive({
    category: product.category_slug,
    brand: product.brand_slug,
    includeUnbranded: true,
    limit: RADAR_SCAN_LIMIT,
  });
  return live
    .filter((entry) => radarService.relatedProductsFor(entry, [product]).length > 0)
    .slice(0, MAX_RADAR_ENTRIES)
    .map((entry) => ({
      id: entry.id,
      title: entry.title,
      summary: entry.summary,
      sourcePortal: entry.source_portal,
      sourceUrl: entry.source_url,
      publishedAt: new Date(entry.published_at).toISOString(),
    }));
}

/**
 * @param {Object} product - Product row (as read by productRepository.findBySlug)
 * @returns {Promise<{products: Array, reports: Array, radarEntries: Array}>} empty lists when nothing is related
 */
async function getRelated(product) {
  const [products, reports, radarEntries] = await Promise.all([
    relatedProducts(product),
    radarRepository.listReportsForProductName(product.name, MAX_REPORTS),
    relatedRadarEntries(product),
  ]);
  return { products, reports, radarEntries };
}

module.exports = { getRelated };
