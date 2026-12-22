const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");

const search = (query = "is lg c4 worth it") => request(app).post("/api/search").send({ query });
const stats = (path) => request(app).get(path).set("Authorization", "Bearer test-stats-key");

const listing = (vendor, title, price, ids = {}) => ({
  title,
  vendor,
  price,
  currency: "USD",
  availability: "in_stock",
  url: `https://${vendor.toLowerCase().replace(/\W/g, "")}.example/p`,
  ...ids,
});

// The agent fake answers from a table of confidences keyed by listing vendor.
function agentSays(confidences) {
  outside.openai.matchListings.use(async (product, listings) =>
    listings.map((l, index) => ({ index, confidence: confidences[l.vendor] ?? 0 })),
  );
}

describe("Cross-Vendor Product matching", () => {
  test("listings with the same model number land on one Product despite different titles", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { modelNumber: "OLED55C4PUA" }),
      listing("Crutchfield", "LG 55-inch OLED evo C4 Series 4K Smart TV (2024)", 1250, { modelNumber: "oled55c4pua" }),
      listing("Amazon", "LG C3 OLED", 999, { modelNumber: "OLED55C3PUA" }),
    ]);

    const res = await search();

    expect(res.body.products).toHaveLength(1);
    expect(res.body.products[0].offers.map((o) => o.vendor)).toEqual(["Crutchfield", "Best Buy"]);
    expect(res.body.products[0].modelNumber).toBe("OLED55C4PUA");
    expect(outside.openai.matchListings.calls).toHaveLength(0);
  });

  test("listings with the same GTIN land on one Product despite different titles", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { gtin: "0195174095001" }),
      listing("Walmart", "Television LG 55in OLED C4 2024", 1280, { gtin: "0195174095001" }),
      listing("Costco", "LG C4 OLED Soundbar Bundle", 1999, { gtin: "0195174099999" }),
    ]);

    const res = await search();
    const product = (await request(app).get("/api/products/lg-c4-oled")).body;

    expect(res.body.products[0].offers.map((o) => o.vendor)).toEqual(["Walmart", "Best Buy"]);
    expect(product.gtin).toBe("0195174095001");
    expect(product.offers).toHaveLength(2);
  });

  test("a listing with a different identifier is never matched, and the agent is not asked", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { modelNumber: "OLED55C4PUA" }),
      listing("Amazon", "LG C4 OLED", 900, { modelNumber: "OLED55C3PUA" }),
    ]);
    agentSays({ Amazon: 0.99 });

    const res = await search();

    expect(res.body.products[0].offers.map((o) => o.vendor)).toEqual(["Best Buy"]);
    expect(outside.openai.matchListings.calls).toHaveLength(0);
  });

  test("a listing without identifiers is matched when the agent's confidence is above the threshold", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { modelNumber: "OLED55C4PUA" }),
      listing("Newegg", "LG 55in C4 evo OLED TV", 1250),
    ]);
    agentSays({ Newegg: 0.92 });

    const res = await search();

    expect(res.body.products[0].offers.map((o) => o.vendor)).toEqual(["Newegg", "Best Buy"]);
    expect(outside.openai.matchListings.calls).toHaveLength(1);
    expect(outside.openai.matchListings.calls[0][1].map((l) => l.vendor)).toEqual(["Newegg"]);
  });

  test("a low-confidence listing is not shown and is recorded for review", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { modelNumber: "OLED55C4PUA" }),
      listing("Costco", "LG C4 OLED Soundbar Bundle", 1999),
    ]);
    agentSays({ Costco: 0.4 });

    const res = await search();
    const review = await stats("/api/stats/uncertain-matches");

    expect(res.body.products[0].offers.map((o) => o.vendor)).toEqual(["Best Buy"]);
    expect(review.status).toBe(200);
    expect(review.body.data).toHaveLength(1);
    expect(review.body.data[0]).toMatchObject({
      product: "lg-c4-oled",
      vendor: "Costco",
      title: "LG C4 OLED Soundbar Bundle",
      price: 1999,
      confidence: 0.4,
    });
  });

  test("the confidence threshold is configuration", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { modelNumber: "OLED55C4PUA" }),
      listing("Newegg", "LG 55in C4 evo OLED TV", 1250),
    ]);
    agentSays({ Newegg: 0.7 });
    const original = config.matchConfidenceThreshold;
    try {
      config.matchConfidenceThreshold = 0.6;
      const lenient = await search();
      expect(lenient.body.products[0].offers.map((o) => o.vendor)).toContain("Newegg");

      config.matchConfidenceThreshold = 0.9;
      const strict = await search("lg c4 review");
      expect(strict.body.products[0].offers.map((o) => o.vendor)).not.toContain("Newegg");
    } finally {
      config.matchConfidenceThreshold = original;
    }
  });

  test("when the agent is unavailable, listings without identifiers are left out and recorded", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { modelNumber: "OLED55C4PUA" }),
      listing("Newegg", "LG 55in C4 evo OLED TV", 1250),
    ]);
    outside.openai.matchListings.fail("openai down");

    const res = await search();
    const review = await stats("/api/stats/uncertain-matches");

    expect(res.status).toBe(200);
    expect(res.body.products[0].offers.map((o) => o.vendor)).toEqual(["Best Buy"]);
    expect(review.body.data.map((r) => r.vendor)).toEqual(["Newegg"]);
    expect(review.body.data[0].confidence).toBeNull();
  });

  test("the uncertain-match review list requires the stats credential", async () => {
    const res = await request(app).get("/api/stats/uncertain-matches");
    expect(res.status).toBe(401);
  });

  test("a repeated refresh records an uncertain listing once", async () => {
    outside.shopping.searchOffers.use(async () => [
      listing("Best Buy", "LG C4 OLED", 1300, { modelNumber: "OLED55C4PUA" }),
      listing("Costco", "LG C4 OLED Soundbar Bundle", 1999),
    ]);
    agentSays({ Costco: 0.4 });

    await search();
    await request(app).post("/api/search").send({ query: "lg c4 review" });
    const review = await stats("/api/stats/uncertain-matches");

    expect(review.body.data).toHaveLength(1);
  });
});
