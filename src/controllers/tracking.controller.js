const trackingService = require("../services/tracking.service");

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    next(error);
  }
};

/** PUT /api/tracked/:slug (idempotent) */
const track = wrap(async (req, res) => {
  res.status(200).json({ tracked: true, product: await trackingService.track(req.user, req.params.slug) });
});

/** DELETE /api/tracked/:slug */
const untrack = wrap(async (req, res) => {
  await trackingService.untrack(req.user, req.params.slug);
  res.status(204).end();
});

/** GET /api/tracked */
const list = wrap(async (req, res) => {
  res.status(200).json({ products: await trackingService.list(req.user) });
});

/** GET /api/tracked/activity */
const activity = wrap(async (req, res) => {
  res.status(200).json({ activity: await trackingService.getActivity(req.user) });
});

module.exports = { track, untrack, list, activity };
