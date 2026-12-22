const { createFake } = require("./create-fake");
const completion = require("../../fixtures/openai-lg-c4.json");
const { normalizeModelName } = require("../../../src/providers/shopping.normalize");

// Radar: the default model restates the item's first sentence, quotes nothing, cites the item URL,
// and the verification step finds nothing wrong. Tests override these to misbehave.
const firstSentence = (item) => (item.text.split(/(?<=\.)\s/)[0] || item.title).trim();

module.exports = {
  writeRadarEntry: createFake(async (item) => ({
    summary: firstSentence(item),
    quote: null,
    sourceUrl: item.url,
  })),
  verifyRadarSummary: createFake(async () => ({ addsClaims: false, unsupported: [] })),
  generateAnalysis: createFake(async () => JSON.parse(JSON.stringify(completion))),
  // Product matching: the default agent is sure only of listings titled exactly like the Product.
  matchListings: createFake(async (product, listings) =>
    listings.map((l, index) => ({
      index,
      confidence: normalizeModelName(l.title) === normalizeModelName(product.name) ? 0.95 : 0.1,
    })),
  ),
};
