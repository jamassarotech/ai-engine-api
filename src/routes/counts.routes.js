const express = require("express");
const countsRepository = require("../repositories/counts.repository");

const router = express.Router();

// GET /api/counts - reports completed, sources analysed, Products tracked (all from stored data)
router.get("/counts", async (req, res, next) => {
  try {
    res.status(200).json(await countsRepository.getCounts());
  } catch (error) {
    next(error);
  }
});

module.exports = router;
