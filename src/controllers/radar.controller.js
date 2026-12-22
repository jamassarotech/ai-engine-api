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

/** POST /api/radar/:id/report {reason} (public, no sign-in) */
async function report(req, res, next) {
  try {
    res.status(200).json(await radarService.reportEntry(req.params.id, req.body && req.body.reason, req.ip));
  } catch (error) {
    next(error);
  }
}

/** GET /api/admin/radar/reported (stats key) */
async function reported(req, res, next) {
  try {
    res.status(200).json(await radarService.listReported());
  } catch (error) {
    next(error);
  }
}

/** POST /api/admin/radar/:id/restore (stats key) */
async function restore(req, res, next) {
  try {
    res.status(200).json(await radarService.restoreEntry(req.params.id));
  } catch (error) {
    next(error);
  }
}

module.exports = { list, ingest, report, reported, restore };
