const categoryRepository = require("../repositories/category.repository");
const { NotFoundError } = require("../utils/errors");

/**
 * Category Service
 * Categories with their product types, Brands and Products
 */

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
  const [info, rows] = await Promise.all([
    describe(category),
    categoryRepository.findProducts(category.id, filters),
  ]);
  return {
    ...info,
    products: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      brand: r.brand_name,
      productType: r.type_name,
    })),
  };
}

module.exports = { listCategories, getCategory };
