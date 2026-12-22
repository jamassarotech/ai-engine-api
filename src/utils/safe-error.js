/**
 * Error text that is safe to store or log: URLs (they can carry tokens or credentials) are
 * replaced and the length is bounded.
 */
const MAX_LENGTH = 200;

function safeErrorText(error) {
  const text = String((error && error.message) || error || "");
  const clean = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]").replace(/\s+/g, " ").trim();
  return clean.length > MAX_LENGTH ? `${clean.slice(0, MAX_LENGTH - 1)}…` : clean;
}

/** A short error class for reporting (never the message): the error code, else its name. */
function errorClassOf(error) {
  const raw = (error && (error.code || (error.originalError && error.originalError.code) || error.name)) || "Error";
  return String(raw).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40) || "Error";
}

module.exports = { safeErrorText, errorClassOf, MAX_LENGTH };
