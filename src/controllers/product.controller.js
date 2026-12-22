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

/**
 * GET /api/products/:slug/price-history
 */
async function getPriceHistory(req, res, next) {
  try {
    res.status(200).json(await productService.getPriceHistory(req.params.slug));
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/admin/refresh-offers (operator credential)
 * Runs the background Offer refresh once and reports the outcome
 */
async function refreshOffers(req, res, next) {
  try {
    res.status(200).json(await productService.refreshViewedProducts());
  } catch (error) {
    next(error);
  }
}

module.exports = { getBySlug, getPriceHistory, refreshOffers };
