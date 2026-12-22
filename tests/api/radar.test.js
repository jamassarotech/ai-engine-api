const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");

const AUTH = { Authorization: "Bearer test-stats-key" };
const ingest = () => request(app).post("/api/admin/ingest-radar").set(AUTH);
const list = (qs = "") => request(app).get(`/api/radar${qs}`);

describe("Tech Radar ingestion and listing", () => {
  test("ingesting a portal feed fixture publishes Radar Entries with a source URL", async () => {
    const run = await ingest();
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({ published: 3 });

    const res = await list("?category=tvs");
    expect(res.status).toBe(200);
    expect(res.body.entries).toHaveLength(3);
    const entry = res.body.entries.find((e) => e.sourceUrl === "https://news.samsung.com/us/neo-qled-2027");
    expect(entry).toMatchObject({
      title: "Samsung unveils the 2027 Neo QLED lineup",
      sourcePortal: "Samsung Newsroom",
      category: { slug: "tvs", name: "TVs" },
      brand: { slug: "samsung", name: "Samsung" },
      status: "live",
      quote: null,
      publishedAt: "2026-12-14T09:00:00.000Z",
    });
    expect(entry.summary).toBe("Samsung today announced its 2027 Neo QLED TVs.");
    // Atom feeds are read too, without a Brand
    const atom = res.body.entries.find((e) => e.sourcePortal === "RTINGS");
    expect(atom.brand).toBeNull();
    expect(outside.feed.fetchFeed.calls.map((c) => c[0]).sort()).toEqual([
      "https://feeds.test/rtings.atom",
      "https://feeds.test/samsung.xml",
    ]);
  });

  test("lists newest first and filters by Category and limit", async () => {
    await ingest();
    const res = await list();
    expect(res.body.entries.map((e) => e.publishedAt)).toEqual([
      "2026-12-17T10:00:00.000Z",
      "2026-12-15T09:00:00.000Z",
      "2026-12-14T09:00:00.000Z",
    ]);
    expect((await list("?limit=1")).body.entries).toHaveLength(1);
    expect((await list("?category=tech")).body.entries).toEqual([]);
    expect((await list("?limit=abc")).status).toBe(400);
  });

  test("an entry whose source is not on the approved list is not published", async () => {
    await ingest();
    const res = await list();
    expect(res.body.entries.map((e) => e.sourceUrl)).not.toContain("https://ads.example.net/promo/1");
  });

  test("an entry citing a source other than the approved item is rejected", async () => {
    outside.openai.writeRadarEntry.use(async (item) => ({
      summary: "Fine summary.",
      quote: null,
      sourceUrl: item.url.includes("tizen") ? "https://evil.example.net/x" : item.url,
    }));
    const run = await ingest();
    expect(run.body.published).toBe(2);
    const urls = (await list()).body.entries.map((e) => e.sourceUrl);
    expect(urls).not.toContain("https://news.samsung.com/us/tizen-free-channels");
  });

  test("a quote that is not verbatim in the source is dropped; a verbatim one is kept", async () => {
    outside.openai.writeRadarEntry.use(async (item) => ({
      summary: "Samsung announced its 2027 Neo QLED TVs.",
      quote: item.url.includes("neo-qled")
        ? "Every screen is built to cut reflections in bright rooms,"
        : "Samsung promises the best picture ever made",
      sourceUrl: item.url,
    }));
    await ingest();
    const entries = (await list("?category=tvs")).body.entries;
    const bySource = (u) => entries.find((e) => e.sourceUrl === u);
    expect(bySource("https://news.samsung.com/us/neo-qled-2027").quote).toBe(
      "Every screen is built to cut reflections in bright rooms,",
    );
    const dropped = bySource("https://news.samsung.com/us/tizen-free-channels");
    expect(dropped).toBeDefined(); // the entry still publishes, only the quote goes
    expect(dropped.quote).toBeNull();
  });

  test("a summary the verification step flags as adding a claim is rejected", async () => {
    outside.openai.writeRadarEntry.use(async (item) => ({
      summary: "Samsung TV Plus now offers 500 free channels.",
      quote: null,
      sourceUrl: item.url,
    }));
    outside.openai.verifyRadarSummary.use(async (summary) => ({
      addsClaims: summary.includes("500"),
      unsupported: ["500 free channels"],
    }));
    const run = await ingest();
    expect(run.body.published).toBe(0);
    expect(run.body.rejected).toBe(4); // includes the unapproved-portal item
    expect((await list()).body.entries).toEqual([]);
  });

  test("ingesting again does not duplicate entries or call the model again", async () => {
    await ingest();
    const calls = outside.openai.writeRadarEntry.calls.length;
    const second = await ingest();
    expect(second.body).toMatchObject({ published: 0, skipped: 3 });
    expect(outside.openai.writeRadarEntry.calls.length).toBe(calls);
    expect((await list()).body.entries).toHaveLength(3);
  });

  test("one failing feed does not stop the others", async () => {
    outside.feed.fetchFeed.use(async (url) => {
      if (url.includes("samsung")) throw new Error("feed down");
      return [{ title: "RTINGS item", url: "https://www.rtings.com/tv/x", publishedAt: "2026-12-17T10:00:00.000Z", text: "Body text." }];
    });
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 1, failedPortals: 1 });
  });

  test("adding a portal to the approved list needs no code change", async () => {
    const file = path.join(os.tmpdir(), `radar-portals-${process.pid}.json`);
    fs.writeFileSync(file, JSON.stringify({
      portals: [{ name: "Engadget", feedUrl: "https://feeds.test/engadget.xml", category: "tvs", domains: ["engadget.com"] }],
    }));
    const original = config.radarPortalsFile;
    config.radarPortalsFile = file;
    try {
      outside.feed.fetchFeed.use(async () => [
        { title: "New OLED TV", url: "https://www.engadget.com/new-oled", publishedAt: "2026-12-18T10:00:00.000Z", text: "A new OLED TV." },
      ]);
      await ingest();
      const res = await list("?category=tvs");
      expect(res.body.entries.map((e) => e.sourcePortal)).toEqual(["Engadget"]);
    } finally {
      config.radarPortalsFile = original;
      fs.unlinkSync(file);
    }
  });

  test("ingestion is refused without the stats key", async () => {
    expect((await request(app).post("/api/admin/ingest-radar")).status).toBe(401);
  });

  test("hidden entries are not listed", async () => {
    await ingest();
    const { pool } = require("../../src/db/connection");
    await pool.query("UPDATE radar_entries SET status = 'hidden' WHERE source_url LIKE '%tizen%'");
    expect((await list()).body.entries).toHaveLength(2);
  });
});

describe("feed parsing", () => {
  const { normalizeFeed } = require("../../src/providers/feed.normalize");
  test("reads RSS and Atom, stripping markup from the item text", () => {
    const rss = normalizeFeed(fs.readFileSync(path.join(__dirname, "../fixtures/radar-feed-samsung.xml"), "utf8"));
    expect(rss[0].text).toBe(
      'Samsung today announced its 2027 Neo QLED TVs. The lineup adds a new anti-glare panel. "Every screen is built to cut reflections in bright rooms," the company said.',
    );
    const atom = normalizeFeed(fs.readFileSync(path.join(__dirname, "../fixtures/radar-feed-rtings.atom"), "utf8"));
    expect(atom[0]).toMatchObject({ url: "https://www.rtings.com/tv/news/first-144hz-mini-led", publishedAt: "2026-12-17T10:00:00.000Z" });
  });
});
