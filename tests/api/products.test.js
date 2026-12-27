const request = require("supertest");
const app = require("../../src/app");
const outside = require("../support/outside-services");
const { toolStep, finalStep } = require("../support/agent-steps");
const { normalizeShoppingResults } = require("../../src/providers/shopping.normalize");

const search = (query) => request(app).post("/api/search").send({ query });

describe("Products and Offers on the Research Report", () => {
  test("the report lists its Products, each with Offers ordered by price then availability", async () => {
    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.recommendations).toBeUndefined();
    expect(res.body.products).toHaveLength(1);
    const product = res.body.products[0];
    expect(product).toMatchObject({ name: "LG C4 OLED", slug: "lg-c4-oled", score: 90 });
    expect(product.offers.map((o) => [o.vendor, o.price, o.availability])).toEqual([
      ["B&H Photo", 1196.99, "in_stock"],
      ["Best Buy", 1296.99, "in_stock"],
      ["Crutchfield", 1399, "in_stock"],
      ["Walmart", 1296.99, "out_of_stock"],
    ]);
    expect(product.offers[0]).toMatchObject({
      vendor: "B&H Photo",
      currency: "USD",
      url: "https://www.bhphoto.example/lg-c4",
    });
    expect(new Date(product.offers[0].lastCheckedAt).getTime()).toBeGreaterThan(Date.now() - 60000);
  });

  test("an out-of-stock Offer ranks after in-stock Offers even when it is the cheapest", async () => {
    outside.shopping.searchOffers.use(async () =>
      normalizeShoppingResults(require("../fixtures/shopping-lg-c4.json")).map((o) =>
        o.vendor === "B&H Photo" ? { ...o, availability: "out_of_stock" } : o,
      ),
    );
    const res = await search("is lg c4 worth it");

    expect(res.body.products[0].offers.map((o) => [o.vendor, o.availability])).toEqual([
      ["Best Buy", "in_stock"],
      ["Crutchfield", "in_stock"],
      ["B&H Photo", "out_of_stock"],
      ["Walmart", "out_of_stock"],
    ]);
  });

  test("only Offers for the same model name are kept", async () => {
    const res = await search("is lg c4 worth it");
    const vendors = res.body.products[0].offers.map((o) => o.vendor);

    expect(vendors).not.toContain("Costco");
    expect(vendors).not.toContain("Amazon");
  });

  test("the Product endpoint returns the Product with its Offers by slug", async () => {
    await search("is lg c4 worth it");
    const res = await request(app).get("/api/products/lg-c4-oled");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "LG C4 OLED", slug: "lg-c4-oled" });
    expect(res.body.offers).toHaveLength(4);
    expect(res.body.offers[0].vendor).toBe("B&H Photo");
  });

  test("an unknown Product slug is a 404", async () => {
    const res = await request(app).get("/api/products/nope");
    expect(res.status).toBe(404);
  });

  test("a Product with no Offers returns an empty list", async () => {
    outside.shopping.searchOffers.use(async () => []);

    const res = await search("is lg c4 worth it");

    expect(res.body.products[0].offers).toEqual([]);
    const page = await request(app).get("/api/products/lg-c4-oled");
    expect(page.body.offers).toEqual([]);
  });

  test("an aggregator outage still returns the report, with no Offers", async () => {
    outside.shopping.searchOffers.fail("aggregator down");

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.products[0].offers).toEqual([]);
    expect(res.body.summary.verdict).toBeTruthy();
  });

  test("a cached report also carries its Products and Offers", async () => {
    await search("is lg c4 worth it");
    const res = await request(app).get("/api/search/is-lg-c4-worth-it");

    expect(res.body.metadata.cached).toBe(true);
    expect(res.body.products[0].slug).toBe("lg-c4-oled");
    expect(res.body.products[0].offers).toHaveLength(4);
    expect(outside.shopping.searchOffers.calls).toHaveLength(1);
  });

  test("a Query with no recommended Products has no Products and never calls the aggregator", async () => {
    const analysis = JSON.parse(JSON.stringify(require("../fixtures/openai-lg-c4.json").analysis));
    analysis.recommendations = [];
    outside.openai.agentStep.script([
      toolStep([["search_youtube", { query: "why is my wifi slow" }], ["search_reddit", { query: "why is my wifi slow" }]]),
      finalStep(analysis),
    ]);

    const res = await search("why is my wifi slow");

    expect(res.body.products).toEqual([]);
    expect(outside.shopping.searchOffers.calls).toHaveLength(0);
  });

  test("a researched Product is refreshed, not duplicated, by a second Query", async () => {
    await search("is lg c4 worth it");
    await search("lg c4 review");
    const res = await request(app).get("/api/products/lg-c4-oled");

    expect(res.body.offers).toHaveLength(4);
  });
});
