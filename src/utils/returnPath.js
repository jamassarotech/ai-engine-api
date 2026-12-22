/**
 * The page a shopper asked to sign in from. Only same-site paths are accepted; anything else
 * (another site, a protocol-relative URL, a non-path value) is dropped so the shopper lands on the default page.
 */

const MAX_LENGTH = 500;

function safeReturnPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return null;
  if (value[0] !== "/" || value[1] === "/" || value[1] === "\\") return null;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null;
  // The auth pages themselves are never a destination (would loop)
  if (/^\/auth(\/|\?|#|$)/.test(value)) return null;
  return value;
}

module.exports = { safeReturnPath };
