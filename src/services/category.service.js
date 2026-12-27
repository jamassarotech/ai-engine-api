const categoryRepository = require("../repositories/category.repository");
const productViewsRepository = require("../repositories/product-views.repository");
const mediaService = require("./product-media.service");
const config = require("../config");
const clock = require("../utils/clock");
const { createTtlCache } = require("../utils/ttl-cache");
const { NotFoundError } = require("../utils/errors");

/**
 * Category Service
 * Categories with their product types, Brands and Products
 */

const DAY_MS = 24 * 3600 * 1000;

const mostViewedCache = createTtlCache();

async function describe(category) {
  const [productTypes, brands, starterQuestions] = await Promise.all([
    categoryRepository.findProductTypes(category.id),
    categoryRepository.findBrands(category.id),
    categoryRepository.findStarterQuestions(category.id),
  ]);
  return { slug: category.slug, name: category.name, productTypes, brands, starterQuestions };
}

async function listCategories() {
  const categories = await categoryRepository.listCategories();
  return Promise.all(categories.map(describe));
}

/**
 * @param {string} slug
 * @param {{brand?: string, type?: string}} filters - Brand slug and product type slug
 */
async function getCategory(slug, filters = {}) {
  const category = await categoryRepository.findCategoryBySlug(slug);
  if (!category) throw new NotFoundError("Category not found");
  const viewedSince = new Date(clock.now().getTime() - config.mostViewedWindowDays * DAY_MS);
  const [info, rows, viewed] = await Promise.all([
    describe(category),
    categoryRepository.findProducts(category.id, filters),
    mostViewedCache.getOrLoad(category.id, () =>
      productViewsRepository.findMostViewed(category.id, viewedSince, config.mostViewedLimit)),
  ]);
  return {
    ...info,
    products: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      brand: r.brand_name,
      productType: r.type_name,
      image: mediaService.presentImages(r.name, r.image_url ? [r.image_url] : [])[0] || null,
      // The best Offer a shopper can buy (see Offer ordering); null when the Product has none
      bestPrice: r.store_count > 0
        ? { price: r.best_price, currency: r.currency, availability: r.availability, stores: r.store_count, checkedAt: r.checked_at }
        : null,
    })),
    // Empty when nothing in the Category was viewed within the window (the page hides the section)
    mostViewed: viewed.map((r) => ({
      slug: r.slug,
      name: r.name,
      brand: r.brand_name,
      productType: r.type_name,
      views: r.views,
    })),
  };
}

module.exports = { listCategories, getCategory };
