const express = require("express");
const trackingController = require("../controllers/tracking.controller");
const { requireSession } = require("../middleware/sessionAuth");

const router = express.Router();

// All routes act on the signed-in shopper's own tracking only.
router.get("/tracked", requireSession, trackingController.list);
router.get("/tracked/activity", requireSession, trackingController.activity);
router.put("/tracked/:slug", requireSession, trackingController.track);
router.delete("/tracked/:slug", requireSession, trackingController.untrack);

module.exports = router;
