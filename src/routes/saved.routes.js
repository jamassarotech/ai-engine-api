const express = require("express");
const savedController = require("../controllers/saved.controller");
const { requireSession } = require("../middleware/sessionAuth");

const router = express.Router();

// All saved routes need a signed-in shopper (Bearer session token, ticket #17).
router.use(requireSession);
router.get("/", savedController.list);
router.post("/", savedController.save);
router.delete("/:type/:slug", savedController.unsave);

module.exports = router;
