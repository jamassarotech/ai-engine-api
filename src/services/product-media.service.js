const { isWebUrl } = require("../utils/url");

/**
 * Images and key specifications a Product learns from its matched Offers.
 * Pure functions; the Offers come from the shopping aggregator (see shopping.normalize).
 */

const MAX_IMAGES = 6;
const MAX_SPECS = 12;
const MAX_URL_LENGTH = 2048;
const MAX_SPEC_TEXT_LENGTH = 200;

const validImage = (url) => isWebUrl(url) && url.length <= MAX_URL_LENGTH;
const validSpec = (spec) =>
  Boolean(spec) &&
  typeof spec.label === "string" && spec.label.length > 0 && spec.label.length <= MAX_SPEC_TEXT_LENGTH &&
  typeof spec.value === "string" && spec.value.length > 0 && spec.value.length <= MAX_SPEC_TEXT_LENGTH;

/** Distinct usable image URLs, in the given order, at most MAX_IMAGES. */
function distinctImages(urls) {
  const seen = new Set();
  for (const url of urls) if (validImage(url)) seen.add(url);
  return [...seen].slice(0, MAX_IMAGES);
}

/** Distinct image URLs, in Offer order. */
function collectImages(offers) {
  return distinctImages(offers.map((offer) => offer.image));
}

/** One value per label (the first seen, labels compared case-insensitively), in Offer order. */
function collectSpecs(offers) {
  const specs = new Map();
  for (const offer of offers) {
    for (const spec of offer.specs || []) {
      if (!validSpec(spec)) continue;
      const key = spec.label.toLowerCase();
      if (!specs.has(key)) specs.set(key, spec);
    }
  }
  return [...specs.values()].slice(0, MAX_SPECS);
}

/** Stored images first, then the newly found ones, distinct and capped. */
function mergeImages(stored, found) {
  return distinctImages([...(stored || []), ...found]);
}

/** Stored labels are kept (in place); a new value wins for its label; new labels follow; capped. */
function mergeSpecs(stored, found) {
  const merged = new Map();
  for (const spec of (stored || []).filter(validSpec)) merged.set(spec.label.toLowerCase(), spec);
  for (const spec of found) {
    const key = spec.label.toLowerCase();
    merged.set(key, merged.has(key) ? { ...merged.get(key), value: spec.value } : spec);
  }
  return [...merged.values()].slice(0, MAX_SPECS);
}

/** Images as the Product page shows them, with alt text. */
function presentImages(productName, urls) {
  return (urls || []).map((url, i, all) => ({
    url,
    alt: `${productName}${all.length > 1 ? `, image ${i + 1} of ${all.length}` : ""}`,
  }));
}

module.exports = { collectImages, collectSpecs, mergeImages, mergeSpecs, presentImages };
