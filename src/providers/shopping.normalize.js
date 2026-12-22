/**
 * Turns a SerpApi Google Shopping response into Offers.
 * Pure functions, shared by the provider and the test fake.
 */

const CURRENCY_SYMBOLS = { "$": "USD", "€": "EUR", "£": "GBP" };

function detectCurrency(priceText) {
  const symbol = Object.keys(CURRENCY_SYMBOLS).find((s) => String(priceText || "").includes(s));
  return symbol ? CURRENCY_SYMBOLS[symbol] : "USD";
}

function detectAvailability(item) {
  const text = `${item.delivery || ""} ${item.tag || ""}`;
  if (/out of stock/i.test(text)) return "out_of_stock";
  if (/pre-?order/i.test(text)) return "preorder";
  return "in_stock";
}

/** Normalized form of a Product name (the Product's unique key). */
function normalizeModelName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Identifiers are compared case-insensitively and ignoring punctuation. */
function cleanIdentifier(value) {
  const cleaned = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cleaned || null;
}

/** Offer links are rendered as hrefs: only plain web links are allowed. */
function isWebUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Specifications arrive as "Label: value" extensions; other extensions (delivery notes) are not specs. */
function parseSpecs(extensions) {
  if (!Array.isArray(extensions)) return [];
  return extensions
    .map((text) => /^([^:]{1,40}):\s*(.{1,120})$/.exec(String(text).trim()))
    .filter(Boolean)
    .map((m) => ({ label: m[1].trim(), value: m[2].trim() }));
}

/**
 * @param {Object} response - SerpApi response ({ shopping_results: [...] })
 * @returns {Array<{title, vendor, price, currency, availability, url, modelNumber, gtin, image, specs}>}
 */
function normalizeShoppingResults(response) {
  const results = (response && response.shopping_results) || [];
  return results
    .map((item) => ({
      title: item.title,
      vendor: item.source,
      price: typeof item.extracted_price === "number" ? item.extracted_price : null,
      currency: detectCurrency(item.price),
      availability: detectAvailability(item),
      url: item.link || item.product_link,
      modelNumber: cleanIdentifier(item.model_number),
      gtin: cleanIdentifier(item.gtin),
      image: isWebUrl(item.thumbnail) ? item.thumbnail : null,
      specs: parseSpecs(item.extensions),
    }))
    .filter((offer) => offer.title && offer.vendor && offer.price !== null && isWebUrl(offer.url));
}

module.exports = { normalizeShoppingResults, normalizeModelName, cleanIdentifier };
