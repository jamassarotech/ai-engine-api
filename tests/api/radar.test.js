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
    const atom = res.body.entries.find((e) => e.sourcePortal === "Example Tech News");
    expect(atom.brand).toBeNull();
    expect(outside.feed.fetchFeed.calls.map((c) => c[0]).sort()).toEqual([
      "https://feeds.test/example.atom",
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
      return [{ title: "Example Tech News item", url: "https://www.example-tech.test/tv/x", publishedAt: "2026-12-17T10:00:00.000Z", text: "Body text." }];
    });
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 1, failedSources: 1 });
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

describe("Radar: report a problem (ADR 0002 guardrail 4)", () => {
  const entryBySource = async (needle) => (await list()).body.entries.find((e) => e.sourceUrl.includes(needle));
  const report = (id, reason = "The summary is wrong", ip = "10.0.0.1") =>
    request(app).post(`/api/radar/${id}/report`).set("X-Forwarded-For", ip).send({ reason });
  const reported = () => request(app).get("/api/admin/radar/reported").set(AUTH);
  const restore = (id) => request(app).post(`/api/admin/radar/${id}/restore`).set(AUTH);

  test("reporting an entry hides it from the Radar listing at once, with no sign-in", async () => {
    await ingest();
    const entry = await entryBySource("tizen");
    const res = await report(entry.id);
    expect(res.status).toBe(200);
    const after = (await list()).body.entries;
    expect(after).toHaveLength(2);
    expect(after.map((e) => e.id)).not.toContain(entry.id);
    expect((await list("?category=tvs")).body.entries.map((e) => e.id)).not.toContain(entry.id);
  });

  test("a report needs a reason and an existing entry", async () => {
    await ingest();
    const entry = await entryBySource("tizen");
    expect((await request(app).post(`/api/radar/${entry.id}/report`).send({})).status).toBe(400);
    expect((await report(999999)).status).toBe(404);
    expect((await report("abc")).status).toBe(400);
    expect((await list()).body.entries).toHaveLength(3);
  });

  test("admins list reported entries with their reasons, and restore one after checking", async () => {
    await ingest();
    const entry = await entryBySource("tizen");
    await report(entry.id, "Wrong channel count", "10.0.0.1");
    await report(entry.id, "Not what the portal said", "10.0.0.2");

    const res = await reported();
    expect(res.status).toBe(200);
    expect(res.body.entries).toHaveLength(1);
    expect(res.body.entries[0]).toMatchObject({ id: entry.id, title: entry.title, status: "hidden" });
    expect(res.body.entries[0].reports.map((r) => r.reason).sort()).toEqual(["Not what the portal said", "Wrong channel count"]);
    expect(res.body.entries[0].reports[0].reportedAt).toEqual(expect.any(String));

    expect((await restore(entry.id)).status).toBe(200);
    expect((await list()).body.entries.map((e) => e.id)).toContain(entry.id);
    expect((await reported()).body.entries).toEqual([]);
  });

  test("the admin actions need the stats key; restoring an unknown entry is a 404", async () => {
    expect((await request(app).get("/api/admin/radar/reported")).status).toBe(401);
    expect((await request(app).post("/api/admin/radar/1/restore")).status).toBe(401);
    expect((await restore(999999)).status).toBe(404);
  });

  test("one client reporting the same entry twice counts once", async () => {
    await ingest();
    const entry = await entryBySource("tizen");
    await report(entry.id, "first", "10.0.0.1");
    const again = await report(entry.id, "second", "10.0.0.1");
    expect(again.status).toBe(200);
    expect((await reported()).body.entries[0].reports).toHaveLength(1);
  });

  test("a restored entry stays live even if the same client reports it again", async () => {
    await ingest();
    const entry = await entryBySource("tizen");
    await report(entry.id, "first", "10.0.0.1");
    await restore(entry.id);
    await report(entry.id, "again", "10.0.0.1");
    expect((await list()).body.entries.map((e) => e.id)).toContain(entry.id);
    // a different client can still report it
    await report(entry.id, "other", "10.0.0.9");
    expect((await list()).body.entries.map((e) => e.id)).not.toContain(entry.id);
  });
});

describe("Radar: the same story from different portals is one entry", () => {
  const samsungItem = {
    title: "Samsung unveils the 2027 Neo QLED lineup",
    url: "https://news.samsung.com/us/neo-qled-2027",
    publishedAt: "2026-12-14T09:00:00.000Z",
    text: "Samsung today announced its 2027 Neo QLED TVs.",
  };
  const exampleItem = {
    title: "Samsung unveils 2027 Neo QLED TV lineup",
    url: "https://www.example-tech.test/tv/news/samsung-2027-neo-qled",
    publishedAt: "2026-12-15T10:00:00.000Z",
    text: "Samsung has announced the 2027 Neo QLED TV lineup.",
  };
  const feeds = (samsung, example) =>
    outside.feed.fetchFeed.use(async (url) => (url.includes("samsung") ? samsung : example));

  test("two items about one story publish one entry citing both sources", async () => {
    feeds([samsungItem], [exampleItem]);
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 1, merged: 1 });
    const entries = (await list()).body.entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].sources).toEqual([
      { portal: "Samsung Newsroom", url: "https://news.samsung.com/us/neo-qled-2027", modelConfirmed: false },
      // a merged source records that the model confirmed it, not only the title overlap
      { portal: "Example Tech News", url: "https://www.example-tech.test/tv/news/samsung-2027-neo-qled", modelConfirmed: true },
    ]);
    // the single-source fields keep working: the first source stays the primary one
    expect(entries[0]).toMatchObject({ sourcePortal: "Samsung Newsroom", sourceUrl: samsungItem.url });
    // the model confirmed the match, and no second summary was written
    expect(outside.openai.confirmRadarDuplicate.calls).toHaveLength(1);
    expect(outside.openai.writeRadarEntry.calls).toHaveLength(1);
  });

  test("ingesting again does not add the merged source twice", async () => {
    feeds([samsungItem], [exampleItem]);
    await ingest();
    const second = await ingest();
    expect(second.body).toMatchObject({ published: 0, merged: 0, skipped: 2 });
    expect((await list()).body.entries[0].sources).toHaveLength(2);
  });

  test("unrelated stories stay separate, without asking the model", async () => {
    feeds([samsungItem], [{
      title: "We tested the first 144Hz mini-LED gaming TV",
      url: "https://www.example-tech.test/tv/news/first-144hz-mini-led",
      publishedAt: "2026-12-15T10:00:00.000Z",
      text: "Our testing found the TV reaches 1,200 nits.",
    }]);
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 2, merged: 0 });
    const entries = (await list()).body.entries;
    expect(entries).toHaveLength(2);
    for (const e of entries) expect(e.sources).toHaveLength(1);
    expect(outside.openai.confirmRadarDuplicate.calls).toHaveLength(0);
  });

  test("similar titles stay separate when the model does not confirm the match", async () => {
    outside.openai.confirmRadarDuplicate.use(async () => ({ sameStory: false }));
    feeds([samsungItem], [exampleItem]);
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 2, merged: 0 });
    expect((await list()).body.entries).toHaveLength(2);
  });

  test("similar stories far apart in time stay separate", async () => {
    feeds([samsungItem], [{ ...exampleItem, publishedAt: "2027-02-20T10:00:00.000Z" }]);
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 2, merged: 0 });
    expect(outside.openai.confirmRadarDuplicate.calls).toHaveLength(0);
  });

  test("two items from the same portal are never merged", async () => {
    feeds([samsungItem, { ...samsungItem, url: "https://news.samsung.com/us/neo-qled-2027-update", publishedAt: "2026-12-15T09:00:00.000Z" }], []);
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 2, merged: 0 });
  });

  test("a reported entry stays hidden when another portal covers the same story", async () => {
    feeds([samsungItem], []);
    await ingest();
    const [entry] = (await list()).body.entries;
    await request(app).post(`/api/radar/${entry.id}/report`).send({ reason: "wrong" });
    feeds([samsungItem], [exampleItem]);
    await ingest();
    expect((await list()).body.entries).toEqual([]);
    const admin = await request(app).get("/api/admin/radar/reported").set(AUTH);
    expect(admin.body.entries[0].sources).toHaveLength(2);
  });
});

describe("feed parsing", () => {
  const { normalizeFeed } = require("../../src/providers/feed.normalize");
  test("reads RSS and Atom, stripping markup from the item text", () => {
    const rss = normalizeFeed(fs.readFileSync(path.join(__dirname, "../fixtures/radar-feed-samsung.xml"), "utf8"));
    expect(rss[0].text).toBe(
      'Samsung today announced its 2027 Neo QLED TVs. The lineup adds a new anti-glare panel. "Every screen is built to cut reflections in bright rooms," the company said.',
    );
    const atom = normalizeFeed(fs.readFileSync(path.join(__dirname, "../fixtures/radar-feed-example.atom"), "utf8"));
    expect(atom[0]).toMatchObject({ url: "https://www.example-tech.test/tv/news/first-144hz-mini-led", publishedAt: "2026-12-17T10:00:00.000Z" });
  });
});

describe("Radar: guardrails on where an item may come from", () => {
  test("an item on another approved Source's domain, served by this feed, is rejected", async () => {
    outside.feed.fetchFeed.use(async (url) => (url.includes("samsung")
      ? [{ title: "Looks like Example Tech News", url: "https://www.example-tech.test/tv/news/fake", publishedAt: "2026-12-17T10:00:00.000Z", text: "Body text." }]
      : []));
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 0, rejected: 1 });
    expect(outside.openai.writeRadarEntry.calls).toHaveLength(0);
  });

  test("a story from a feed cannot be merged into an entry by an item outside that feed's domain", async () => {
    const samsungItem = { title: "Samsung unveils the 2027 Neo QLED lineup", url: "https://news.samsung.com/us/neo-qled-2027", publishedAt: "2026-12-14T09:00:00.000Z", text: "Samsung today announced its 2027 Neo QLED TVs." };
    const spoof = { title: "Samsung unveils 2027 Neo QLED TV lineup", url: "https://evil.example.net/neo-qled", publishedAt: "2026-12-15T10:00:00.000Z", text: "Samsung has announced it." };
    outside.feed.fetchFeed.use(async (url) => (url.includes("samsung") ? [samsungItem] : [spoof]));
    const run = await ingest();
    expect(run.body).toMatchObject({ published: 1, merged: 0, rejected: 1 });
    expect((await list()).body.entries[0].sources).toHaveLength(1);
  });
});

describe("Radar: AI spend", () => {
  const logs = async () => {
    const res = await request(app).get("/api/stats/logs").set(AUTH);
    const rows = res.body.data || res.body;
    return Array.isArray(rows) ? rows : rows.logs || [];
  };

  test("the AI spend of an ingestion run is recorded in the search log as radar:ingest", async () => {
    const run = await ingest();
    // 3 published entries x (write + verify) calls of 0.0004
    expect(run.body.aiCostUSD).toBeCloseTo(0.0024, 6);
    const row = (await logs()).find((r) => r.query === "radar:ingest");
    expect(Number(row.ai_cost)).toBeCloseTo(0.0024, 6);
  });

  test("the run stops when the daily budget is used up, and says so", async () => {
    const original = config.dailyBudgetUSD;
    config.dailyBudgetUSD = 0.0005; // room for one item (0.0008 spent), not for a second
    try {
      const run = await ingest();
      expect(run.body).toMatchObject({ budgetExhausted: true, published: 1, status: "partial" });
      expect(run.body.considered).toBeLessThan(5);
    } finally {
      config.dailyBudgetUSD = original;
    }
  });
});
