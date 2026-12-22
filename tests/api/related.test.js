const path = require("path");
const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");
const pool = require("../../src/db/connection").pool;

const clock = require("../../src/utils/clock");
const AUTH = { Authorization: "Bearer test-stats-key" };
const search = (query) => request(app).post("/api/search").send({ query });
const related = async (slug) => (await request(app).get(`/api/products/${slug}`)).body.related;

// Make the AI report recommend these Products.
function recommend(...recs) {
  const completion = JSON.parse(JSON.stringify(require("../fixtures/openai-lg-c4.json")));
  completion.analysis.recommendations = recs.map((r) => ({ summary: "ok", score: 80, ...r }));
  outside.openai.agentStep.useReport(completion.analysis);
  outside.shopping.searchOffers.use(async () => []);
}

describe("Product page: related Products and research", () => {
  test("a Product with nothing related has empty lists", async () => {
    recommend({ name: "Acme Widget 3000" });
    await search("acme widget review");
    await pool.query("UPDATE queries SET status = 'failed'");

    expect(await related("acme-widget-3000")).toEqual({ products: [], reports: [], radarEntries: [] });
  });

  test("Products of the same Category are related, never the Product itself; same Brand first", async () => {
    recommend({ name: "Samsung S90D OLED", brand: "Samsung", category: "tvs", productType: "tvs" });
    await search("samsung s90d");
    recommend({ name: "LG G4 OLED", brand: "LG", category: "tvs", productType: "tvs" });
    await search("lg g4");
    recommend({ name: "MacBook Air M3", brand: "Apple", category: "tech", productType: "laptops" });
    await search("macbook air");
    recommend({ name: "LG C4 OLED", brand: "LG", category: "tvs", productType: "tvs" });
    await search("lg c4");

    const { products } = await related("lg-c4-oled");

    expect(products.map((p) => p.slug)).toEqual(["lg-g4-oled", "samsung-s90d-oled"]);
    expect(products[0]).toEqual({
      slug: "lg-g4-oled",
      name: "LG G4 OLED",
      brand: { slug: "lg", name: "LG" },
      category: { slug: "tvs", name: "TVs" },
    });
  });

  test("Products compared with it in a Research Report are related, even in another Category", async () => {
    recommend(
      { name: "Acme Widget 3000" },
      { name: "Zeta Gadget 9" },
    );
    await search("acme widget vs zeta gadget");

    expect((await related("acme-widget-3000")).products.map((p) => p.slug)).toEqual(["zeta-gadget-9"]);
    expect((await related("zeta-gadget-9")).products.map((p) => p.slug)).toEqual(["acme-widget-3000"]);
  });

  test("a Product is listed once when it is both compared and in the same Category", async () => {
    recommend(
      { name: "LG C4 OLED", brand: "LG", category: "tvs", productType: "tvs" },
      { name: "Samsung S90D OLED", brand: "Samsung", category: "tvs", productType: "tvs" },
    );
    await search("lg c4 vs samsung s90d");

    expect((await related("lg-c4-oled")).products.map((p) => p.slug)).toEqual(["samsung-s90d-oled"]);
  });

  test("linked Research Reports are completed ones that recommend the Product", async () => {
    await search("is lg c4 worth it");
    await pool.query("UPDATE queries SET status = 'failed' WHERE slug = 'is-lg-c4-worth-it'");
    expect((await related("lg-c4-oled")).reports).toEqual([]);

    await pool.query("UPDATE queries SET status = 'completed' WHERE slug = 'is-lg-c4-worth-it'");
    const { reports } = await related("lg-c4-oled");
    expect(reports).toEqual([{ slug: "is-lg-c4-worth-it", title: expect.any(String) }]);
    expect(reports[0].title.length).toBeGreaterThan(0);
  });

  describe("Radar Entries", () => {
    let original;
    beforeEach(() => {
      original = config.radarPortalsFile;
      config.radarPortalsFile = path.join(__dirname, "../fixtures/radar-portals-tech.json");
    });
    afterEach(() => {
      config.radarPortalsFile = original;
    });
    const ingest = () => request(app).post("/api/admin/ingest-radar").set(AUTH);

    test("live Radar Entries that name the Product are linked; hidden ones are not", async () => {
      await search("is lg c4 worth it");
      await ingest();

      const { radarEntries } = await related("lg-c4-oled");
      expect(radarEntries).toHaveLength(1);
      expect(radarEntries[0]).toMatchObject({
        title: expect.stringContaining("LG C4"),
        sourcePortal: expect.any(String),
        sourceUrl: expect.stringContaining("lg-c4-price-cut"),
        publishedAt: expect.any(String),
      });

      await pool.query("UPDATE radar_entries SET status = 'hidden'");
      expect((await related("lg-c4-oled")).radarEntries).toEqual([]);
    });

    test("a Product no Radar Entry names has none", async () => {
      recommend({ name: "Acme Widget 3000" });
      await search("acme widget review");
      await ingest();

      expect((await related("acme-widget-3000")).radarEntries).toEqual([]);
    });
  });

  test("a Radar Entry is found even when many newer entries of other Categories exist", async () => {
    await search("is lg c4 worth it");
    const { rows } = await pool.query("SELECT (SELECT id FROM categories WHERE slug = 'tvs') AS tvs, (SELECT id FROM categories WHERE slug = 'tech') AS tech");
    await pool.query(
      `INSERT INTO radar_entries (category_id, title, summary, source_portal, source_url, published_at, status)
       VALUES ($1, 'LG C4 OLED price cut', 'Cheaper', 'Portal', 'https://p.example/old', NOW() - interval '30 days', 'live')`,
      [rows[0].tvs],
    );
    await pool.query(
      `INSERT INTO radar_entries (category_id, title, summary, source_portal, source_url, published_at, status)
       SELECT $1, 'Laptop news ' || g, 'x', 'Portal', 'https://p.example/n' || g, NOW() - g * interval '1 minute', 'live'
       FROM generate_series(1, 250) g`,
      [rows[0].tech],
    );

    expect((await related("lg-c4-oled")).radarEntries.map((e) => e.sourceUrl)).toEqual(["https://p.example/old"]);
  });

  test("a Product's Radar matches are cached for a short while", async () => {
    const original = config.shortCacheTtlMinutes;
    config.shortCacheTtlMinutes = 10;
    clock.setNow("2026-02-01T10:00:00Z");
    try {
      await search("is lg c4 worth it");
      expect((await related("lg-c4-oled")).radarEntries).toEqual([]);
      await pool.query(
        `INSERT INTO radar_entries (category_id, title, summary, source_portal, source_url, published_at, status)
         VALUES ((SELECT id FROM categories WHERE slug = 'tvs'), 'LG C4 OLED deal', 'x', 'Portal', 'https://p.example/new', NOW(), 'live')`,
      );
      expect((await related("lg-c4-oled")).radarEntries).toEqual([]);
      clock.setNow("2026-02-01T10:11:00Z");
      expect((await related("lg-c4-oled")).radarEntries).toHaveLength(1);
    } finally {
      config.shortCacheTtlMinutes = original;
      clock.reset();
    }
  });
});
