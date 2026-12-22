const savedService = require("../services/saved.service");

/** GET /api/saved -> { items } (the signed-in shopper's own) */
async function list(req, res, next) {
  try {
    res.status(200).json(await savedService.list(req.user.id));
  } catch (error) {
    next(error);
  }
}

/** POST /api/saved { type: 'report'|'product', slug } -> 201 (200 if already saved) */
async function save(req, res, next) {
  try {
    const { type, slug } = req.body || {};
    const { created } = await savedService.save(req.user.id, type, slug);
    res.status(created ? 201 : 200).json({ type, slug, saved: true });
  } catch (error) {
    next(error);
  }
}

/** DELETE /api/saved/:type/:slug -> 204 */
async function unsave(req, res, next) {
  try {
    await savedService.unsave(req.user.id, req.params.type, req.params.slug);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

module.exports = { list, save, unsave };
