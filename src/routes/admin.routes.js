const express = require("express");
const productController = require("../controllers/product.controller");
const radarController = require("../controllers/radar.controller");
const adminController = require("../controllers/admin.controller");

/**
 * Admin routes, mounted at /api/admin behind the stats key.
 */
const router = express.Router();

router.post("/refresh-offers", productController.refreshOffers);
router.post("/ingest-radar", radarController.ingest);
router.get("/radar/reported", radarController.reported);
router.post("/radar/:id/restore", radarController.restore);
router.get("/job-runs", adminController.listJobRuns);

module.exports = router;
