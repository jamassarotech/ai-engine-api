const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const clock = require("../../src/utils/clock");
const outside = require("../support/outside-services");
const { pool } = require("../../src/db/connection");

const DAY = 24 * 3600 * 1000;
const T0 = new Date("2026-01-10T12:00:00Z").getTime();

function recommend(...recs) {
  const completion = JSON.parse(JSON.stringify(require("../fixtures/openai-lg-c4.json")));
  completion.analysis.recommendations = recs.map((r) => ({ summary: "ok", score: 80, ...r }));
  outside.openai.agentStep.useReport(completion.analysis);
  outside.shopping.searchOffers.use(async () => []);
}
const view = (slug, times = 1) =>
  Promise.all(Array.from({ length: times }, () => request(app).get(`/api/products/${slug}`)));
const mostViewed = async (category = "tvs") =>
  (await request(app).get(`/api/categories/${category}`)).body.mostViewed;

describe("Category page: most-viewed Products", () => {
  beforeEach(async () => {
    clock.setNow(T0);
    recommend(
      { name: "Samsung S90D OLED", brand: "Samsung", category: "tvs", productType: "tvs" },
      { name: "LG C4 OLED", brand: "LG", category: "tvs", productType: "tvs" },
      { name: "MacBook Air M3", brand: "Apple", category: "tech", productType: "laptops" },
    );
    await request(app).post("/api/search").send({ query: "best oled and laptop" });
    // Start every test from zero views
    await pool.query("DELETE FROM product_view_counts");
  });

  test("lists the Category's Products in order of views, with the number of views", async () => {
    await view("lg-c4-oled", 3);
    await view("samsung-s90d-oled", 1);
    await view("macbook-air-m3", 5); // another Category

    expect(await mostViewed("tvs")).toEqual([
      expect.objectContaining({ slug: "lg-c4-oled", name: "LG C4 OLED", brand: "LG", views: 3 }),
      expect.objectContaining({ slug: "samsung-s90d-oled", views: 1 }),
    ]);
    expect((await mostViewed("tech")).map((p) => p.slug)).toEqual(["macbook-air-m3"]);
  });

  test("only views within the window count (default 7 days)", async () => {
    await view("lg-c4-oled", 4);
    clock.setNow(T0 + 6 * DAY);
    await view("samsung-s90d-oled", 1);
    expect((await mostViewed()).map((p) => p.slug)).toEqual(["lg-c4-oled", "samsung-s90d-oled"]);

    clock.setNow(T0 + 9 * DAY); // the LG views are now older than the window
    expect((await mostViewed()).map((p) => [p.slug, p.views])).toEqual([["samsung-s90d-oled", 1]]);
  });

  test("a Category with no viewed Products has an empty list", async () => {
    expect(await mostViewed("tvs")).toEqual([]);
    await view("lg-c4-oled", 2);
    clock.setNow(T0 + 30 * DAY);
    expect(await mostViewed("tvs")).toEqual([]);
  });

  test("views are counted without storing anything that identifies the visitor", async () => {
    await request(app).get("/api/products/lg-c4-oled").set("Authorization", "Bearer x").set("X-Forwarded-For", "203.0.113.9");
    const { rows } = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'product_view_counts' ORDER BY column_name",
    );
    expect(rows.map((r) => r.column_name)).toEqual(["day", "product_id", "views"]);
  });

  test("migrations can be re-run", async () => {
    const sql = require("fs").readFileSync(
      require("path").join(__dirname, "../../src/db/migrations/190_product_view_counts.sql"), "utf8");
    await view("lg-c4-oled", 2);
    await pool.query(sql);
    await pool.query(sql);
    expect((await mostViewed())[0].views).toBe(2);
  });

  test("the list is cached for a short while", async () => {
    const original = config.shortCacheTtlMinutes;
    config.shortCacheTtlMinutes = 10;
    try {
      await view("lg-c4-oled", 1);
      expect((await mostViewed())[0].views).toBe(1);
      await view("lg-c4-oled", 2);
      expect((await mostViewed())[0].views).toBe(1);
      clock.setNow(T0 + 11 * 60 * 1000);
      expect((await mostViewed())[0].views).toBe(3);
    } finally {
      config.shortCacheTtlMinutes = original;
    }
  });
});
