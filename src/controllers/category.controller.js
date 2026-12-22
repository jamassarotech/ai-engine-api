const categoryService = require("../services/category.service");

/** GET /api/categories */
async function list(req, res, next) {
  try {
    res.status(200).json(await categoryService.listCategories());
  } catch (error) {
    next(error);
  }
}

/** GET /api/categories/:slug?brand=<slug>&type=<slug> */
async function getBySlug(req, res, next) {
  try {
    const one = (v) => (typeof v === "string" && v ? v : undefined);
    const { brand, type } = req.query;
    res.status(200).json(
      await categoryService.getCategory(req.params.slug, { brand: one(brand), type: one(type) }),
    );
  } catch (error) {
    next(error);
  }
}

module.exports = { list, getBySlug };
