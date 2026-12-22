const categoryRepository = require("../repositories/category.repository");

/**
 * Classification Service
 * Gives a Product its Category, Brand and product type: from what the research report says,
 * falling back to the Query (and the Product name). Anything unknown stays null.
 */

// Words that reveal a product type when the report did not name one (keyed by product type slug).
const TYPE_KEYWORDS = {
  tvs: /\b(tvs?|televisions?|oled|qled|mini[- ]?led)\b/i,
  laptops: /\b(laptops?|macbooks?|notebooks?|chromebooks?)\b/i,
  smartphones: /\b(phones?|smartphones?|iphones?|galaxy s\d*|pixel)\b/i,
  handhelds: /\b(handhelds?|steam deck|rog ally|legion go|switch lite)\b/i,
  consoles: /\b(consoles?|playstation|ps[345]( pro)?|xbox|nintendo switch|switch 2)\b/i,
  accessories: /\b(controllers?|gamepads?|gaming headsets?|joy-?cons?)\b/i,
};

// Product lines that name their Brand without saying so (keyed by Brand slug).
const BRAND_ALIASES = {
  sony: /\b(playstation|ps[345]|dualsense)\b/i,
  microsoft: /\bxbox\b/i,
  nintendo: /\b(nintendo|switch (2|oled|lite)|joy-?cons?)\b/i,
  valve: /\bsteam deck\b/i,
};

// Accessory terms beat console terms in the same phrase: "Xbox Wireless Controller" is not a console.
const NOT_A_CONSOLE = /\b(controllers?|gamepads?|headsets?|headphones?|monitors?|keyboards?|mouse|mice|docks?|chargers?)\b/i;
const CONSOLE_SLUGS = new Set(["consoles", "handhelds"]);

const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

function mentionsAlias(text, brand) {
  return Boolean(BRAND_ALIASES[brand.slug] && BRAND_ALIASES[brand.slug].test(text));
}

function mentions(text, brand) {
  const escaped = brand.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "i").test(text);
}

// Returns { brand, byAlias }: a Brand found only through a product line (alias) is a weak signal
// and must never decide the Category.
function pickBrand(rec, queryText, brands) {
  const named = brands.find((b) => same(b.slug, rec.brand) || same(b.name, rec.brand));
  if (named) return { brand: named, byAlias: false };
  const byName = brands.find((b) => mentions(rec.name || "", b)) || brands.find((b) => mentions(queryText || "", b));
  if (byName) return { brand: byName, byAlias: false };
  // product lines (PlayStation, Xbox) name their Brand only in the Product's own name
  const alias = brands.find((b) => mentionsAlias(rec.name || "", b));
  return alias ? { brand: alias, byAlias: true } : { brand: null, byAlias: false };
}

function pickType(rec, queryText, types) {
  const named = types.find((t) => same(t.slug, rec.productType) || same(t.name, rec.productType));
  if (named) return named;
  // The keyword that appears first wins: "Steam Deck OLED" is a handheld, "best tv for ps5" a TV.
  for (const text of [rec.name || "", queryText || ""]) {
    const blocked = NOT_A_CONSOLE.test(text);
    let found = null;
    let at = Infinity;
    for (const t of types) {
      if (blocked && CONSOLE_SLUGS.has(t.slug)) continue;
      const m = TYPE_KEYWORDS[t.slug] && TYPE_KEYWORDS[t.slug].exec(text);
      if (m && m.index < at) { found = t; at = m.index; }
    }
    if (found) return found;
  }
  return null;
}

/**
 * @param {{name: string, brand?: string, category?: string, productType?: string}} rec
 * @param {string} queryText
 * @returns {Promise<{categoryId: ?number, brandId: ?number, productTypeId: ?number}>}
 */
async function classify(rec, queryText) {
  const data = await categoryRepository.findClassificationData();
  const { brand, byAlias } = pickBrand(rec, queryText, data.brands);
  let type = pickType(rec, queryText, data.types);
  let category = data.categories.find((c) => same(c.slug, rec.category)) || null;

  if (type && category && type.category_id !== category.id) {
    // The report contradicts itself: trust the category, drop the type.
    type = null;
  }
  if (!category && type) category = data.categories.find((c) => c.id === type.category_id);
  if (!category && brand && !byAlias) {
    const owning = data.links.filter((l) => l.brand_id === brand.id);
    if (owning.length === 1) category = data.categories.find((c) => c.id === owning[0].category_id);
  }
  // A Category with a single product type implies it.
  if (category && !type) {
    const inCategory = data.types.filter((t) => t.category_id === category.id);
    if (inCategory.length === 1) type = inCategory[0];
  }

  return {
    categoryId: category ? category.id : null,
    brandId: brand ? brand.id : null,
    productTypeId: type ? type.id : null,
  };
}

module.exports = { classify };
