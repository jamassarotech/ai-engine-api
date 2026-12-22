const authService = require("../services/auth.service");

function bearerToken(req) {
  const header = req.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

/** Resolves `Authorization: Bearer <session token>` to req.user / req.sessionToken. Never rejects. */
async function loadSession(req, res, next) {
  try {
    const token = bearerToken(req);
    const user = await authService.getUserForSession(token);
    if (user) {
      req.user = user;
      req.sessionToken = token;
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** Rejects with 401 unless the request carries a valid session. */
async function requireSession(req, res, next) {
  await loadSession(req, res, (err) => {
    if (err) return next(err);
    if (!req.user) {
      res.set("WWW-Authenticate", "Bearer");
      return res.status(401).json({ error: "Unauthorized", message: "Sign in required" });
    }
    next();
  });
}

module.exports = { loadSession, requireSession };
