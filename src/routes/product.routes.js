const express = require("express");
const productController = require("../controllers/product.controller");

const router = express.Router();

router.get("/products/:slug", productController.getBySlug);
router.get("/products/:slug/price-history", productController.getPriceHistory);
router.get("/products/:slug/evidence", productController.getEvidence);

module.exports = router;
