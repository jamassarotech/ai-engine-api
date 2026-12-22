/**
 * Images and key specifications a Product learns from its matched Offers.
 * Pure functions; the Offers come from the shopping aggregator (see shopping.normalize).
 */

const MAX_IMAGES = 6;
const MAX_SPECS = 12;

/** Distinct image URLs, in Offer order. */
function collectImages(offers) {
  const urls = [];
  for (const offer of offers) {
    if (offer.image && !urls.includes(offer.image)) urls.push(offer.image);
  }
  return urls.slice(0, MAX_IMAGES);
}

/** One value per label (the first seen, labels compared case-insensitively), in Offer order. */
function collectSpecs(offers) {
  const specs = new Map();
  for (const offer of offers) {
    for (const spec of offer.specs || []) {
      const key = spec.label.toLowerCase();
      if (!specs.has(key)) specs.set(key, spec);
    }
  }
  return [...specs.values()].slice(0, MAX_SPECS);
}

module.exports = { collectImages, collectSpecs };
