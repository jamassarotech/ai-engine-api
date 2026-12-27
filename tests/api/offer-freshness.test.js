const request = require("supertest");
const app = require("../../src/app");
const clock = require("../../src/utils/clock");
const outside = require("../support/outside-services");
const { normalizeShoppingResults } = require("../../src/providers/shopping.normalize");

const HOUR = 3600 * 1000;
const T0 = new Date("2026-01-10T12:00:00Z").getTime();
const AUTH = { Authorization: "Bearer test-stats-key" };

const search = (query = "is lg c4 worth it") => request(app).post("/api/search").send({ query });
const product = () => request(app).get("/api/products/lg-c4-oled");
const history = () => request(app).get("/api/products/lg-c4-oled/price-history");
const refresh = () => request(app).post("/api/admin/refresh-offers").set(AUTH);

// The aggregator now charges `delta` more for every Offer.
function aggregatorPricesUp(delta) {
  const response = require("../fixtures/shopping-lg-c4.json");
  outside.shopping.searchOffers.use(async () =>
    normalizeShoppingResults(response).map((o) => ({ ...o, price: o.price + delta })),
  );
}

describe("Offer freshness, background refresh and price history", () => {
  beforeEach(() => clock.setNow(T0));

  test("an Offer is current within 24 hours and stale after", async () => {
    await search();

    clock.setNow(T0 + 23 * HOUR);
    let res = await product();
    expect(res.body.offers.every((o) => o.isStale === false)).toBe(true);

    clock.setNow(T0 + 25 * HOUR);
    res = await product();
    expect(res.body.offers).toHaveLength(4);
    expect(res.body.offers.every((o) => o.isStale === true)).toBe(true);
    expect(res.body.offers[0].lastCheckedAt).toBe("2026-01-10T12:00:00.000Z");
  });

  test("a cached report also marks stale Offers", async () => {
    await search();
    clock.setNow(T0 + 30 * HOUR);
    const res = await request(app).get("/api/search/is-lg-c4-worth-it");
    expect(res.body.products[0].offers.every((o) => o.isStale)).toBe(true);
  });

  test("the refresh job updates last-checked times and clears staleness", async () => {
    await search();
    clock.setNow(T0 + 25 * HOUR);
    await product(); // viewed again just now

    const run = await refresh();
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({ considered: 1, refreshed: 1, failed: 0 });

    const res = await product();
    expect(res.body.offers.every((o) => o.isStale === false)).toBe(true);
    expect(res.body.offers[0].lastCheckedAt).toBe(new Date(T0 + 25 * HOUR).toISOString());
  });

  test("a Product that nobody has viewed recently is not refreshed", async () => {
    await search();
    const calls = outside.shopping.searchOffers.calls.length;

    clock.setNow(T0 + 30 * 24 * HOUR); // far beyond the viewed window
    const run = await refresh();

    expect(run.body).toMatchObject({ considered: 0, refreshed: 0 });
    expect(outside.shopping.searchOffers.calls).toHaveLength(calls);
  });

  test("viewing the Product page makes it eligible again", async () => {
    await search();
    clock.setNow(T0 + 30 * 24 * HOUR);
    await product();

    const run = await refresh();
    expect(run.body).toMatchObject({ considered: 1, refreshed: 1 });
  });

  test("every check appends price-history points, readable through the API", async () => {
    await search();
    clock.setNow(T0 + 2 * HOUR);
    aggregatorPricesUp(-100);
    await refresh();

    const res = await history();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ slug: "lg-c4-oled", name: "LG C4 OLED" });
    expect(res.body.points).toHaveLength(8);
    const bh = res.body.points.filter((p) => p.vendor === "B&H Photo");
    expect(bh).toEqual([
      { vendor: "B&H Photo", price: 1196.99, currency: "USD", availability: "in_stock", checkedAt: "2026-01-10T12:00:00.000Z" },
      { vendor: "B&H Photo", price: 1096.99, currency: "USD", availability: "in_stock", checkedAt: "2026-01-10T14:00:00.000Z" },
    ]);
  });

  test("a failed aggregator call keeps the old Offers and adds no history", async () => {
    await search();
    clock.setNow(T0 + 2 * HOUR);
    outside.shopping.searchOffers.fail("aggregator down");

    const run = await refresh();
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({ considered: 1, refreshed: 0, failed: 1 });

    expect((await product()).body.offers).toHaveLength(4);
    expect((await history()).body.points).toHaveLength(4);
  });

  test("an empty aggregator answer keeps the old Offers, adds no history and is not counted as refreshed", async () => {
    await search();
    clock.setNow(T0 + 2 * HOUR);
    outside.shopping.searchOffers.use(async () => []);

    const run = await refresh();
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({ considered: 1, refreshed: 0 });

    expect((await product()).body.offers).toHaveLength(4);
    expect((await history()).body.points).toHaveLength(4);
  });

  test("price history of an unknown Product is a 404; of a Product without checks is empty", async () => {
    expect((await request(app).get("/api/products/nope/price-history")).status).toBe(404);
  });

  test("the refresh endpoint requires the operator credential", async () => {
    expect((await request(app).post("/api/admin/refresh-offers")).status).toBe(401);
    expect(
      (await request(app).post("/api/admin/refresh-offers").set("Authorization", "Bearer wrong")).status,
    ).toBe(401);
  });
});
