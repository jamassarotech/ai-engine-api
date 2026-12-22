const productViewsRepository = require("../repositories/product-views.repository");
const config = require("../config");
const clock = require("../utils/clock");
const logger = require("../utils/logger");

/**
 * Product View Service
 * Decides which Product page requests count as a view. Client addresses are only used here, in
 * memory, to count one view per client per Product per window; they are never stored or logged.
 */

const BOT_USER_AGENT = /bot|crawl|spider|slurp|curl|wget|python-requests|httpclient|headless|preview|facebookexternalhit/i;
const MAX_REMEMBERED = 50000;

// "<ip>|<Product slug>" -> time (ms) the view was counted
const recent = new Map();

function remember(key, now, windowMs) {
  if (recent.size >= MAX_REMEMBERED) {
    for (const [k, at] of recent) if (now - at >= windowMs) recent.delete(k);
    if (recent.size >= MAX_REMEMBERED) recent.clear();
  }
  recent.set(key, now);
}

/** True when this request should add a view: a real page read, not a bot, not a repeat within the window. */
function shouldCount(product, { ip, userAgent, method } = {}) {
  if (method === "HEAD") return false;
  if (userAgent && BOT_USER_AGENT.test(userAgent)) return false;
  const windowMs = config.viewCountDedupeMinutes * 60 * 1000;
  if (!(windowMs > 0)) return true;
  const now = clock.now().getTime();
  const key = `${ip || ""}|${product.slug}`;
  const last = recent.get(key);
  if (last !== undefined && now - last < windowMs) return false;
  remember(key, now, windowMs);
  return true;
}

/** Count a view if it qualifies. A failure to count is logged and never fails the page. */
async function countView(product, visitor) {
  if (!shouldCount(product, visitor)) return;
  try {
    await productViewsRepository.recordView(product.id, clock.now());
  } catch (error) {
    logger.error("Could not count a Product view", { error: error.message, productId: product.id });
  }
}

module.exports = { countView };
