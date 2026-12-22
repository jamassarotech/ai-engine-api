const radarService = require("../services/radar.service");

/** GET /api/radar?category=&brand=&limit= */
async function list(req, res, next) {
  try {
    const one = (v) => (typeof v === "string" && v ? v : undefined);
    const limit = radarService.parseLimit(req.query.limit);
    res.status(200).json(
      await radarService.listEntries({ category: one(req.query.category), brand: one(req.query.brand), limit }),
    );
  } catch (error) {
    next(error);
  }
}

/** POST /api/admin/ingest-radar (stats key) */
async function ingest(req, res, next) {
  try {
    res.status(200).json(await radarService.ingestAll());
  } catch (error) {
    next(error);
  }
}

module.exports = { list, ingest };
