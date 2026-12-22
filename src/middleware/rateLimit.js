const clock = require("../utils/clock");
const { RateLimitError } = require("../utils/errors");

/**
 * Small in-memory sliding-window limiter (one API instance; counts reset on restart).
 * `create({ name, max, windowMs })` returns `{ hit(key) }`: it throws a RateLimitError once
 * `key` has been seen more than `max` times within `windowMs`. `max` and `windowMs` may be
 * functions so configuration is read on every call.
 */
const limiters = [];

function create({ name, max, windowMs }) {
  const hits = new Map();
  const limiter = {
    name,
    hit(key) {
      const now = clock.now().getTime();
      const window = typeof windowMs === "function" ? windowMs() : windowMs;
      const limit = typeof max === "function" ? max() : max;
      const recent = (hits.get(key) || []).filter((t) => now - t < window);
      if (recent.length >= limit) {
        hits.set(key, recent);
        const error = new RateLimitError("Too many sign-in link requests. Please try again later.");
        error.retryAfterSeconds = Math.max(1, Math.ceil((window - (now - recent[0])) / 1000));
        throw error;
      }
      recent.push(now);
      hits.set(key, recent);
    },
    reset: () => hits.clear(),
  };
  limiters.push(limiter);
  return limiter;
}

/** Forget every count (tests). */
const resetAll = () => limiters.forEach((l) => l.reset());

module.exports = { create, resetAll };
