const request = require("supertest");
const app = require("../../src/app");
const clock = require("../../src/utils/clock");
const outside = require("../support/outside-services");
const { normalizeShoppingResults } = require("../../src/providers/shopping.normalize");

const DAY = 24 * 3600 * 1000;
const T0 = new Date("2026-01-10T12:00:00Z").getTime();
const AUTH = { Authorization: "Bearer test-stats-key" };

const search = () => request(app).post("/api/search").send({ query: "is lg c4 worth it" });
const page = () => request(app).get("/api/products/lg-c4-oled");
const cachedReport = () => request(app).get("/api/search/is-lg-c4-worth-it");
const refresh = () => request(app).post("/api/admin/refresh-offers").set(AUTH);

// The aggregator now charges `delta` more for every Offer, optionally with another availability.
function aggregator(delta, availability) {
  const response = require("../fixtures/shopping-lg-c4.json");
  outside.shopping.searchOffers.use(async () =>
    normalizeShoppingResults(response).map((o) => ({
      ...o,
      price: o.price + delta,
      ...(availability && { availability }),
    })),
  );
}

// First check at T0, a second one `days` later with the new prices.
async function checkedTwice({ delta, days = 1, availability }) {
  await search();
  clock.setNow(T0 + days * DAY);
  aggregator(delta, availability);
  await refresh();
}

describe("Deal Score", () => {
  beforeEach(() => clock.setNow(T0));

  // Worked examples (docs/deal-score.md). Best price B&H 1196.99, then 996.99 / 1396.99.
  // Confidence high (80), 1 pro and 1 con (balanced, +0): sentiment 80.

  test("a price below its history scores high, with an explanation of each input", async () => {
    await checkedTwice({ delta: -200 });

    const { dealScore } = (await page()).body;

    expect(dealScore.value).toBe(91);
    expect(dealScore.explanation).toBe(
      "Price against its last 90 days (50%), review sentiment (35%), availability (15%).",
    );
    expect(dealScore.components.map((c) => [c.key, c.weight, c.value])).toEqual([
      ["price", 50, 96],
      ["sentiment", 35, 80],
      ["availability", 15, 100],
    ]);
    dealScore.components.forEach((c) => expect(typeof c.detail).toBe("string"));
  });

  test("a price above its history scores lower", async () => {
    await checkedTwice({ delta: 200 });

    const { dealScore } = (await page()).body;

    expect(dealScore.value).toBe(49);
    expect(dealScore.components[0]).toMatchObject({ key: "price", value: 11 });
  });

  test("the same score appears on the Products of a cached report", async () => {
    await checkedTwice({ delta: -200 });

    const res = await cachedReport();

    expect(res.body.products[0].dealScore.value).toBe(91);
  });

  test("without price history there is no score", async () => {
    const fresh = await search();
    expect(fresh.body.products[0].dealScore).toBeNull();
    expect((await page()).body.dealScore).toBeNull();
  });

  test("only checks in the last 90 days count as history", async () => {
    await checkedTwice({ delta: -200, days: 100 });

    expect((await page()).body.dealScore).toBeNull();
  });

  test("out of stock everywhere drags the score down", async () => {
    await checkedTwice({ delta: -200, availability: "out_of_stock" });

    const { dealScore } = (await page()).body;

    expect(dealScore.value).toBe(76);
    expect(dealScore.components[2]).toMatchObject({ key: "availability", value: 0 });
  });

  test("without pros and cons in the report there is no sentiment, so no score", async () => {
    outside.openai.generateAnalysis.use(async () => {
      const completion = JSON.parse(JSON.stringify(require("../fixtures/openai-lg-c4.json")));
      completion.analysis.pros = [];
      completion.analysis.cons = [];
      return completion;
    });
    await checkedTwice({ delta: -200 });

    expect((await page()).body.dealScore).toBeNull();
  });

  test("more cons than pros lowers the sentiment input", async () => {
    outside.openai.generateAnalysis.use(async () => {
      const completion = JSON.parse(JSON.stringify(require("../fixtures/openai-lg-c4.json")));
      completion.analysis.cons.push(completion.analysis.cons[0], completion.analysis.cons[0]);
      completion.analysis.confidence = "medium";
      return completion;
    });
    await checkedTwice({ delta: -200 });

    const { dealScore } = (await page()).body;

    // medium 60, pros 1 vs cons 3: balance -0.5 => -10
    expect(dealScore.components[1]).toMatchObject({ key: "sentiment", value: 50 });
  });
});

describe("Public counts", () => {
  test("an empty store reports zeros", async () => {
    const res = await request(app).get("/api/counts");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ reportsCompleted: 0, sourcesAnalysed: 0, productsTracked: 0 });
  });

  test("counts come from stored reports, sources and Products", async () => {
    const first = await search();
    await request(app).post("/api/search").send({ query: "another lg c4 question" });

    const res = await request(app).get("/api/counts");

    expect(res.body.reportsCompleted).toBe(2);
    expect(res.body.sourcesAnalysed).toBe(first.body.metadata.sourceCount * 2);
    expect(res.body.productsTracked).toBe(1);
  });
});
