const config = require("../config");
const clock = require("./clock");

/**
 * Tiny in-memory cache whose entries live `SHORT_CACHE_TTL_MINUTES` (read on every call; 0 turns
 * caching off). Time comes from the clock helper so tests control expiry.
 */
const MAX_ENTRIES = 2000;

function createTtlCache() {
  const entries = new Map();

  /** The cached value for `key`, or the result of `load()` (stored when caching is on). */
  async function getOrLoad(key, load) {
    const ttlMs = config.shortCacheTtlMinutes * 60 * 1000;
    if (!(ttlMs > 0)) return load();
    const now = clock.now().getTime();
    const hit = entries.get(key);
    if (hit && hit.expiresAt > now) return hit.value;
    const value = await load();
    if (entries.size >= MAX_ENTRIES) {
      for (const [k, e] of entries) if (e.expiresAt <= now) entries.delete(k);
      if (entries.size >= MAX_ENTRIES) entries.clear();
    }
    entries.set(key, { value, expiresAt: now + ttlMs });
    return value;
  }

  return { getOrLoad };
}

module.exports = { createTtlCache };
