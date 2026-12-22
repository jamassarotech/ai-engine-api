const express = require("express");
const radarController = require("../controllers/radar.controller");

const router = express.Router();

router.get("/radar", radarController.list);

module.exports = router;
