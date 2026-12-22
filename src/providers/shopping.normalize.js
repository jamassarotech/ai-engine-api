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

/** Same normalized model name === same Product (ticket #6 adds smarter matching). */
function normalizeModelName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * @param {Object} response - SerpApi response ({ shopping_results: [...] })
 * @returns {Array<{title, vendor, price, currency, availability, url}>}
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
    }))
    .filter((offer) => offer.title && offer.vendor && offer.price !== null && offer.url);
}

module.exports = { normalizeShoppingResults, normalizeModelName };
