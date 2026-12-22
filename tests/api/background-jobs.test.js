const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const clock = require("../../src/utils/clock");
const { ProviderError } = require("../../src/utils/errors");
const outside = require("../support/outside-services");

const HOUR = 3600 * 1000;
const T0 = new Date("2026-01-10T12:00:00Z").getTime();
const AUTH = { Authorization: "Bearer test-stats-key" };

const search = () => request(app).post("/api/search").send({ query: "is lg c4 worth it" });
const refresh = () => request(app).post("/api/admin/refresh-offers").set(AUTH);
const ingest = () => request(app).post("/api/admin/ingest-radar").set(AUTH);
const jobRuns = (qs = "") => request(app).get(`/api/admin/job-runs${qs}`).set(AUTH);
const logs = async () => {
  const res = await request(app).get("/api/stats/logs").set(AUTH);
  const rows = res.body.data || res.body;
  return Array.isArray(rows) ? rows : rows.logs || [];
};

const original = { ...config };
afterEach(() => Object.assign(config, original));
beforeEach(() => clock.setNow(T0));

describe("background Offer refresh: AI spend", () => {
  test("the matching spend of a refresh run is recorded in the search log as offers:refresh", async () => {
    await search();
    const before = outside.openai.matchOffers.calls.length;
    clock.setNow(T0 + 25 * HOUR);
    await request(app).get("/api/products/lg-c4-oled"); // viewed again

    await refresh();

    expect(outside.openai.matchOffers.calls.length).toBe(before + 1);
    const row = (await logs()).find((r) => r.query === "offers:refresh");
    expect(Number(row.ai_cost)).toBeCloseTo(0.0004, 6);
  });

  test("when the daily budget is used up the refresh skips matching and says so", async () => {
    await search();
    const before = outside.openai.matchOffers.calls.length;
    clock.setNow(T0 + 25 * HOUR);
    await request(app).get("/api/products/lg-c4-oled");
    config.dailyBudgetUSD = 0.001; // the search above already spent more than this

    const run = await refresh();

    expect(outside.openai.matchOffers.calls.length).toBe(before);
    expect(run.body).toMatchObject({ budgetExhausted: true, status: "partial" });
  });
});

describe("GET /api/admin/job-runs", () => {
  test("needs the operator credential", async () => {
    expect((await request(app).get("/api/admin/job-runs")).status).toBe(401);
  });

  test("starts empty", async () => {
    expect((await jobRuns()).body).toEqual({ runs: [] });
  });

  test("an Offer refresh run is recorded with its counts and status", async () => {
    await search();
    clock.setNow(T0 + 2 * HOUR);
    await request(app).get("/api/products/lg-c4-oled");
    await refresh();

    const { runs } = (await jobRuns()).body;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      job: "offer_refresh",
      status: "ok",
      startedAt: new Date(T0 + 2 * HOUR).toISOString(),
      finishedAt: new Date(T0 + 2 * HOUR).toISOString(),
      counts: { considered: 1, refreshed: 1, failed: 0 },
      error: null,
    });
  });

  test("a refresh where every Product failed is recorded as failed, with the error", async () => {
    await search();
    clock.setNow(T0 + 2 * HOUR);
    await request(app).get("/api/products/lg-c4-oled");
    outside.shopping.searchOffers.use(async () => { throw new Error("aggregator down"); });
    await refresh();

    const [run] = (await jobRuns()).body.runs;
    expect(run).toMatchObject({ job: "offer_refresh", counts: { considered: 1, refreshed: 0, failed: 1 } });
    expect(run.status).toBe("failed");
  });

  test("a Radar ingestion run with a failing feed is recorded as partial, newest run first", async () => {
    outside.feed.fetchFeed.use(async (url) => {
      if (url.includes("samsung")) throw new Error("feed down");
      return [];
    });
    await refresh();
    await ingest();

    const { runs } = (await jobRuns()).body;
    expect(runs.map((r) => r.job)).toEqual(["radar_ingest", "offer_refresh"]);
    expect(runs[0]).toMatchObject({ status: "partial", counts: { sources: 2, failedSources: 1 }, error: "feed down" });
    expect((await jobRuns("?job=offer_refresh")).body.runs).toHaveLength(1);
    expect((await jobRuns("?limit=0")).status).toBe(400);
  });

  test("a Radar ingestion run records, per Source, how many items it fetched or that it failed with the HTTP status", async () => {
    outside.feed.fetchFeed.use(async (url) => {
      if (url.includes("samsung")) throw new ProviderError(`Failed to read feed ${url}`, "feed", { response: { status: 404 } });
      return [];
    });
    await ingest();

    const [run] = (await jobRuns("?job=radar_ingest")).body.runs;
    expect(run.counts.sourceResults).toEqual([
      { source: "Samsung Newsroom", status: "failed", httpStatus: 404, error: "ProviderError" },
      { source: "Example Tech News", status: "ok", fetched: 0 },
    ]);
  });

  test("a Source that returns items reports how many it fetched, and the other Sources still run after a failure", async () => {
    outside.feed.fetchFeed.use(async (url) => {
      if (url.includes("samsung")) throw new Error("socket hang up");
      return [{ title: "Example Tech News item", url: "https://www.example-tech.test/tv/x", publishedAt: "2026-12-17T10:00:00.000Z", text: "Body text." }];
    });
    const res = await ingest();

    expect(res.body.published).toBe(1);
    const [run] = (await jobRuns("?job=radar_ingest")).body.runs;
    expect(run.counts.sourceResults).toEqual([
      { source: "Samsung Newsroom", status: "failed", httpStatus: null, error: "Error" },
      { source: "Example Tech News", status: "ok", fetched: 1 },
    ]);
  });

  test("a failing Source never leaks its feed URL (token, credentials) or an unbounded message", async () => {
    const secretUrl = "https://user:hunter2@feeds.test/samsung.xml?token=SECRET123";
    outside.feed.fetchFeed.use(async (url) => {
      if (url.includes("samsung")) throw new ProviderError(`Failed to read feed ${secretUrl} ${"x".repeat(900)}`, "feed", { response: { status: 500 } });
      return [];
    });
    await ingest();

    const [run] = (await jobRuns("?job=radar_ingest")).body.runs;
    const stored = JSON.stringify(run);
    expect(stored).not.toMatch(/SECRET123|hunter2|feeds\.test\/samsung/);
    expect(run.error.length).toBeLessThanOrEqual(200);
    expect(run.counts.error.length).toBeLessThanOrEqual(200);
  });

  test("Sources not reached because the budget ran out are listed as skipped, each Source once", async () => {
    const original = config.dailyBudgetUSD;
    config.dailyBudgetUSD = 0.0005;
    outside.feed.fetchFeed.use(async (url) => [
      { title: `Item for ${url}`, url: url.includes("samsung") ? "https://news.samsung.com/us/a" : "https://www.example-tech.test/tv/a", publishedAt: "2026-12-17T10:00:00.000Z", text: "Body text." },
      { title: `Second ${url}`, url: url.includes("samsung") ? "https://news.samsung.com/us/b" : "https://www.example-tech.test/tv/b", publishedAt: "2026-12-16T10:00:00.000Z", text: "Other body." },
    ]);
    try {
      await ingest();
    } finally {
      config.dailyBudgetUSD = original;
    }
    const [run] = (await jobRuns("?job=radar_ingest")).body.runs;
    const results = run.counts.sourceResults;
    expect(results.map((r) => r.source)).toEqual(["Samsung Newsroom", "Example Tech News"]);
    expect(results[1]).toEqual({ source: "Example Tech News", status: "skipped", reason: "budget" });
  });

  test("a run that throws is recorded as failed", async () => {
    config.radarPortalsFile = "/nonexistent/radar-portals.json";

    const res = await ingest();

    expect(res.status).toBeGreaterThanOrEqual(500);
    const [run] = (await jobRuns()).body.runs;
    expect(run).toMatchObject({ job: "radar_ingest", status: "failed" });
    expect(run.error).toMatch(/ENOENT/);
  });
});
