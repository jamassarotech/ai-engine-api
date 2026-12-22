const crypto = require("crypto");
const config = require("../config");
const authRepository = require("../repositories/auth.repository");
const emailProvider = require("../providers/email.provider");
const { safeReturnPath } = require("../utils/returnPath");
const { ValidationError, AppError } = require("../utils/errors");

/**
 * Passwordless accounts. Login and session tokens are random, opaque, and stored only as SHA-256 hashes.
 */

const newToken = () => crypto.randomBytes(32).toString("base64url");
const hash = (token) => crypto.createHash("sha256").update(token).digest("hex");

class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") {
    super(message, 401);
  }
}

async function requestMagicLink(email, returnTo) {
  const token = newToken();
  await authRepository.createLoginToken(hash(token), email, config.loginTokenTtlMinutes);
  // The return target travels in the emailed link so it works from any tab or browser; it is never logged.
  const next = safeReturnPath(returnTo);
  const link =
    `${config.siteUrl}/auth/verify?token=${encodeURIComponent(token)}` +
    (next ? `&next=${encodeURIComponent(next)}` : "");
  await emailProvider.sendEmail({
    to: email,
    subject: "Your Deal Advisor sign-in link",
    text:
      `Use this link to sign in to Deal Advisor:\n\n${link}\n\n` +
      `It works once and expires in ${config.loginTokenTtlMinutes} minutes. ` +
      `If you did not ask for it, you can ignore this email.`,
  });
}

async function verifyMagicLink(token, anonymousUserId) {
  const email = await authRepository.consumeLoginToken(hash(token));
  if (!email) throw new ValidationError("This sign-in link is invalid, expired, or already used");

  const user = await authRepository.findOrCreateUser(email);
  if (anonymousUserId) await authRepository.claimAnonymousHistory(anonymousUserId, user.id);

  const sessionToken = newToken();
  await authRepository.createSession(hash(sessionToken), user.id, config.sessionTtlDays);
  return { sessionToken, user: { id: user.id, email: user.email } };
}

async function getUserForSession(sessionToken) {
  if (!sessionToken) return null;
  const user = await authRepository.findUserBySession(hash(sessionToken));
  return user ? { id: user.id, email: user.email } : null;
}

const endSession = (sessionToken) => authRepository.deleteSession(hash(sessionToken));

module.exports = { requestMagicLink, verifyMagicLink, getUserForSession, endSession, UnauthorizedError };
