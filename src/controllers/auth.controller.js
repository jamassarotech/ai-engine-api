const { z } = require("zod");
const authService = require("../services/auth.service");
const { ValidationError } = require("../utils/errors");
const { UUID_V4_REGEX } = require("../utils/validators");

const parse = (schema, body) => {
  const result = schema.safeParse(body);
  if (!result.success) throw new ValidationError(result.error.issues.map((i) => i.message).join(", "));
  return result.data;
};

const requestSchema = z.object({
  email: z.string().trim().toLowerCase().max(320).pipe(z.email("A valid email is required")),
});

const verifySchema = z.object({
  token: z.string().min(1, "token is required").max(200),
  anonymousUserId: z.string().regex(UUID_V4_REGEX, "anonymousUserId must be a valid UUID v4").optional(),
});

async function requestLink(req, res, next) {
  try {
    const { email } = parse(requestSchema, req.body);
    await authService.requestMagicLink(email);
    // Same answer whether or not the email has an account.
    res.status(202).json({ message: "If that address can sign in, a link is on its way" });
  } catch (err) {
    next(err);
  }
}

async function verify(req, res, next) {
  try {
    const { token, anonymousUserId } = parse(verifySchema, req.body);
    res.status(200).json(await authService.verifyMagicLink(token, anonymousUserId));
  } catch (err) {
    next(err);
  }
}

const me = (req, res) => res.status(200).json({ user: req.user });

async function signOut(req, res, next) {
  try {
    await authService.endSession(req.sessionToken);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

module.exports = { requestLink, verify, me, signOut };
