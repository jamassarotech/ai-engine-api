const { createFake } = require("./create-fake");
const response = require("../../fixtures/shopping-lg-c4.json");
const { normalizeShoppingResults } = require("../../../src/providers/shopping.normalize");

// The fixture is a raw SerpApi Google Shopping response; the real normalizer turns it into Offers.
module.exports = {
  searchOffers: createFake(async () => normalizeShoppingResults(response)),
};
