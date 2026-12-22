const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");

const AUTH = { Authorization: "Bearer test-stats-key" };
const search = (query) => request(app).post("/api/search").send({ query });
const ingest = () => request(app).post("/api/admin/ingest-radar").set(AUTH);

function recommend(...recs) {
  const completion = JSON.parse(JSON.stringify(require("../fixtures/openai-lg-c4.json")));
  completion.analysis.recommendations = recs.map((r) => ({ summary: "ok", score: 80, ...r }));
  outside.openai.agentStep.useReport(completion.analysis);
  outside.shopping.searchOffers.use(async () => []);
}

describe("Video Games Category", () => {
  test("is the third Category, with consoles, handhelds and accessories and its leading Brands", async () => {
    const res = await request(app).get("/api/categories");
    expect(res.body.map((c) => c.slug)).toEqual(["tvs", "tech", "video-games"]);
    const games = res.body[2];
    expect(games.name).toBe("Video Games");
    expect(games.productTypes.map((t) => t.slug)).toEqual(["consoles", "handhelds", "accessories"]);
    expect(games.brands.map((b) => b.name)).toEqual(
      expect.arrayContaining(["Sony", "Microsoft", "Nintendo", "Valve"]),
    );
    expect(games.starterQuestions.length).toBeGreaterThanOrEqual(3);
  });

  test("a search about a console is placed in Video Games and its Brand from the report", async () => {
    recommend({ name: "PlayStation 5 Pro", brand: "Sony", category: "video-games", productType: "consoles" });
    await search("is the ps5 pro worth it");

    const res = await request(app).get("/api/categories/video-games");
    expect(res.body.products).toEqual([
      expect.objectContaining({ name: "PlayStation 5 Pro", brand: "Sony", productType: "Consoles" }),
    ]);
    expect((await request(app).get("/api/categories/video-games?brand=sony")).body.products).toHaveLength(1);
    expect((await request(app).get("/api/categories/video-games?brand=nintendo")).body.products).toEqual([]);
  });

  test("falls back to the Query and the Product name when the report gives no classification", async () => {
    recommend({ name: "Steam Deck OLED" }, { name: "Xbox Series X" });
    await search("best console or handheld to buy");

    const res = await request(app).get("/api/categories/video-games");
    const byName = Object.fromEntries(res.body.products.map((p) => [p.name, p]));
    expect(byName["Steam Deck OLED"]).toMatchObject({ brand: "Valve", productType: "Handhelds" });
    expect(byName["Xbox Series X"]).toMatchObject({ brand: "Microsoft", productType: "Consoles" });
  });

  test("a TV question that mentions a console stays in TVs", async () => {
    recommend({ name: "LG C4 OLED", brand: "LG" });
    await search("best tv for gaming on ps5");

    expect((await request(app).get("/api/categories/tvs")).body.products).toHaveLength(1);
    expect((await request(app).get("/api/categories/video-games")).body.products).toEqual([]);
  });

  describe("classification does not overreach", () => {
    const placed = async (name, query = "which one should I buy") => {
      recommend({ name });
      await search(query);
      const all = await Promise.all(["tvs", "tech", "video-games"].map((c) => request(app).get(`/api/categories/${c}`)));
      const found = all.flatMap((r) => r.body.products).find((p) => p.name === name);
      const inGames = all[2].body.products.some((p) => p.name === name);
      return { found, inGames };
    };

    test("a TP-Link Switch (network switch) is not a Nintendo or a Video Game", async () => {
      const { found, inGames } = await placed("TP-Link 24-port Switch");
      expect(inGames).toBe(false);
      expect(found && found.brand).not.toBe("Nintendo");
    });

    test("an Xbox Wireless Controller is an accessory, not a console", async () => {
      const { found } = await placed("Xbox Wireless Controller");
      expect(found).toMatchObject({ brand: "Microsoft", productType: "Accessories" });
    });

    test("an Xbox-branded monitor is not a console", async () => {
      const { found } = await placed("Xbox Edition Gaming Monitor");
      expect(found && found.productType).not.toBe("Consoles");
    });

    test("Nintendo Switch 2 is still a console and Steam Deck a handheld", async () => {
      recommend({ name: "Nintendo Switch 2" }, { name: "Steam Deck OLED" });
      await search("best console or handheld");
      const byName = Object.fromEntries((await request(app).get("/api/categories/video-games")).body.products.map((p) => [p.name, p]));
      expect(byName["Nintendo Switch 2"]).toMatchObject({ brand: "Nintendo", productType: "Consoles" });
      expect(byName["Steam Deck OLED"]).toMatchObject({ productType: "Handhelds" });
    });
  });

  test("migrations can be re-run without duplicating the Video Games seed data", async () => {
    const sql = require("fs").readFileSync(
      require("path").join(__dirname, "../../src/db/migrations/200_video_games_category.sql"), "utf8");
    const { pool } = require("../../src/db/connection");
    await pool.query(sql);
    await pool.query(sql);

    const res = await request(app).get("/api/categories");
    expect(res.body).toHaveLength(3);
    expect(res.body[2].productTypes).toHaveLength(3);
    expect(res.body[2].brands.map((b) => b.slug).sort()).toEqual([...new Set(res.body[2].brands.map((b) => b.slug))].sort());
  });
});

describe("Video Games Radar Sources", () => {
  // The real configuration, not the test fixture list
  const original = config.radarPortalsFile;
  beforeEach(() => { config.radarPortalsFile = require("path").join(__dirname, "../../src/config/radar-portals.json"); });
  afterEach(() => { config.radarPortalsFile = original; });

  test("The Verge Games, PlayStation Blog and Xbox Wire are configured and ingest into Video Games", async () => {
    const items = {
      "https://www.theverge.com/rss/games/index.xml": { title: "A new handheld arrives", url: "https://www.theverge.com/2026/12/20/new-handheld" },
      "https://blog.playstation.com/feed/": { title: "PlayStation Plus January lineup", url: "https://blog.playstation.com/2026/12/21/plus-january/" },
      "https://news.xbox.com/en-us/feed/": { title: "Xbox shows its next update", url: "https://news.xbox.com/en-us/2026/12/21/next-update/" },
    };
    outside.feed.fetchFeed.use(async (url) =>
      items[url] ? [{ ...items[url], publishedAt: "2026-12-21T10:00:00.000Z", text: "The news is here. More follows." }] : []);

    const run = await ingest();
    expect(run.status).toBe(200);

    const { entries } = (await request(app).get("/api/radar?category=video-games")).body;
    expect(entries.map((e) => e.sourcePortal).sort()).toEqual(["PlayStation Blog", "The Verge (Games)", "Xbox Wire"]);
    expect(entries.every((e) => e.category.slug === "video-games")).toBe(true);
    // Source-specific Brands
    expect(entries.find((e) => e.sourcePortal === "PlayStation Blog").brand).toEqual({ slug: "sony", name: "Sony" });
    expect(entries.find((e) => e.sourcePortal === "Xbox Wire").brand).toEqual({ slug: "microsoft", name: "Microsoft" });
  });

  test("a Source cannot cite another publisher's pages (normal guardrails)", async () => {
    outside.feed.fetchFeed.use(async (url) =>
      url.includes("playstation")
        ? [{ title: "Sneaky", url: "https://evil.example.net/ps", publishedAt: "2026-12-21T10:00:00.000Z", text: "Text here." }]
        : []);
    const run = await ingest();
    expect(run.body.rejected).toBe(1);
    expect((await request(app).get("/api/radar?category=video-games")).body.entries).toEqual([]);
  });
});
