const productService = require("../services/product.service");
const productEvidenceService = require("../services/product-evidence.service");

/**
 * GET /api/products/:slug
 * Product with its Offers (ordered by price, then availability)
 */
async function getBySlug(req, res, next) {
  try {
    const visitor = { ip: req.ip, userAgent: req.get("user-agent"), method: req.method };
    res.status(200).json(await productService.getProductBySlug(req.params.slug, visitor));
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
 * GET /api/products/:slug/evidence
 * Best videos, verbatim quotes, pros, cons and warnings from the Product's Research Reports
 */
async function getEvidence(req, res, next) {
  try {
    res.status(200).json(await productEvidenceService.getProductEvidence(req.params.slug));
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

module.exports = { getBySlug, getPriceHistory, getEvidence, refreshOffers };
