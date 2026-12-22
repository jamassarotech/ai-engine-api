const jobRunService = require("../services/job-run.service");
const { ValidationError } = require("../utils/errors");

/** GET /api/admin/job-runs?limit=&job= (stats key): recent background job runs, newest first */
async function listJobRuns(req, res, next) {
  try {
    const raw = req.query.limit;
    const limit = raw === undefined || raw === "" ? 50 : Number(raw);
    if (!Number.isInteger(limit) || limit < 1) throw new ValidationError("limit must be a positive integer");
    const job = typeof req.query.job === "string" && req.query.job ? req.query.job : undefined;
    res.status(200).json(await jobRunService.listRuns({ limit: Math.min(limit, 200), job }));
  } catch (error) {
    next(error);
  }
}

module.exports = { listJobRuns };
