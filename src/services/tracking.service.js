const trackingRepository = require("../repositories/tracking.repository");
const productRepository = require("../repositories/product.repository");
const emailProvider = require("../providers/email.provider");
const config = require("../config");
const clock = require("../utils/clock");
const logger = require("../utils/logger");
const { NotFoundError } = require("../utils/errors");

/**
 * Tracking Service
 * A signed-in shopper tracks Products; a check that lowers a tracked Product's best Offer
 * sends that shopper one alert email.
 */

const ACTIVITY_LIMIT = 50;

async function requireProduct(slug) {
  const product = await productRepository.findBySlug(slug);
  if (!product) throw new NotFoundError("Product not found");
  return product;
}

function bestOffer(offers) {
  // findOffers is ordered by price, then availability
  return offers[0] || null;
}

async function track(user, slug) {
  const product = await requireProduct(slug);
  const best = bestOffer(await productRepository.findOffers(product.id));
  await trackingRepository.track(user.id, product.id, best ? best.price : null, clock.now());
  return { slug: product.slug, name: product.name };
}

async function untrack(user, slug) {
  const product = await requireProduct(slug);
  await trackingRepository.untrack(user.id, product.id);
}

async function list(user) {
  const rows = await trackingRepository.findByUser(user.id);
  return rows.map((r) => ({ slug: r.slug, name: r.name, trackedSince: new Date(r.created_at).toISOString() }));
}

async function getActivity(user) {
  const rows = await trackingRepository.findActivity(user.id, ACTIVITY_LIMIT);
  return rows.map((r) => ({
    product: { slug: r.slug, name: r.name },
    vendor: r.vendor,
    previousPrice: r.previous_price,
    price: r.price,
    change: Math.round((r.price - r.previous_price) * 100) / 100,
    currency: r.currency,
    changedAt: new Date(r.checked_at).toISOString(),
  }));
}

/**
 * Called after a successful Offer check. Moves each tracking shopper's baseline to the new best
 * price and emails those for whom it dropped. A failed email is logged, never retried (no duplicates).
 */
async function afterOfferCheck(product, offers) {
  const best = bestOffer(offers);
  if (!best) return;
  const drops = await trackingRepository.recordBestPrice(product.id, best.price);
  for (const drop of drops) {
    try {
      await emailProvider.sendEmail({
        to: drop.email,
        subject: `Price drop: ${product.name} is now ${best.currency} ${best.price}`,
        text:
          `The best price for ${product.name} dropped from ${best.currency} ${drop.previous_price} ` +
          `to ${best.currency} ${best.price} at ${best.vendor}.\n\n` +
          `See it: ${config.siteUrl}/products/${product.slug}\n` +
          `You are receiving this because you track this price. Stop tracking: ${config.siteUrl}/tracked`,
      });
    } catch (error) {
      logger.error("Price alert email failed", { product: product.slug, error: error.message });
    }
  }
}

module.exports = { track, untrack, list, getActivity, afterOfferCheck };
