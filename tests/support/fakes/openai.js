const { createFake } = require("./create-fake");
const completion = require("../../fixtures/openai-lg-c4.json");
const { normalizeModelName } = require("../../../src/providers/shopping.normalize");

module.exports = {
  generateAnalysis: createFake(async () => JSON.parse(JSON.stringify(completion))),
  // Product matching: the default agent is sure only of listings titled exactly like the Product.
  matchListings: createFake(async (product, listings) =>
    listings.map((l, index) => ({
      index,
      confidence: normalizeModelName(l.title) === normalizeModelName(product.name) ? 0.95 : 0.1,
    })),
  ),
};
