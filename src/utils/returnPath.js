/**
 * The page a shopper asked to sign in from. Only same-site paths are accepted; anything else
 * (another site, a protocol-relative URL, a non-path value) is dropped so the shopper lands on the default page.
 * The path keeps its query string and fragment when the path part passes every check.
 *
 * Mirrored in the web repo (spa-engine-ai, src/lib/auth/returnPath.ts). Both are tested against the same
 * case list: tests/fixtures/return-path-cases.json here, scripts/return-path-cases.json there. Change them together.
 */

const MAX_LENGTH = 500;
// Percent-encoded control characters, "/", "\\" and "." in the path: browsers and proxies decode them into
// "//", "\\" or dot segments after we have validated, so they are never accepted there.
const ENCODED_TRICKS = /%(0[0-9a-f]|1[0-9a-f]|7f|2f|5c|2e)/i;

function safeReturnPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return null;
  if (value[0] !== "/" || value[1] === "/" || value[1] === "\\") return null;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null;
  const path = value.split(/[?#]/, 1)[0];
  if (ENCODED_TRICKS.test(path)) return null;
  // "//" anywhere in the path, and dot segments, can normalise into a protocol-relative URL or an auth page
  if (path.includes("//") || path.split("/").some((segment) => segment === "." || segment === "..")) return null;
  // The auth pages themselves are never a destination (would loop)
  if (/^\/auth(\/|$)/i.test(path)) return null;
  return value;
}

module.exports = { safeReturnPath };
