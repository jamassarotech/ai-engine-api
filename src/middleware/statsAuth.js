const crypto = require("crypto");
const config = require("../config");

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Requires `Authorization: Bearer <STATS_API_KEY>`.
 * If STATS_API_KEY is not configured, every caller is refused.
 */
function requireStatsKey(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";

  if (!config.statsApiKey || !token || !safeEqual(token, config.statsApiKey)) {
    res.set("WWW-Authenticate", "Bearer");
    return res.status(401).json({ error: "Unauthorized", message: "Valid stats credential required" });
  }
  next();
}

module.exports = requireStatsKey;
