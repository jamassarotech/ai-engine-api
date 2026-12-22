const productService = require("../services/product.service");

/**
 * GET /api/products/:slug
 * Product with its Offers (ordered by price, then availability)
 */
async function getBySlug(req, res, next) {
  try {
    res.status(200).json(await productService.getProductBySlug(req.params.slug));
  } catch (error) {
    next(error);
  }
}

module.exports = { getBySlug };
