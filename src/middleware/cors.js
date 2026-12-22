const config = require("../config");

/**
 * CORS: requests carrying an Origin header must come from config.allowedOrigins.
 * Requests without an Origin (server to server, health checks) pass through.
 */
function corsMiddleware(req, res, next) {
  const origin = req.headers.origin;
  if (!origin) return next();

  if (!config.allowedOrigins.includes(origin)) {
    return res.status(403).json({ error: "Forbidden", message: "Origin not allowed" });
  }

  res.header("Access-Control-Allow-Origin", origin);
  res.header("Vary", "Origin");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");

  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
}

module.exports = corsMiddleware;
