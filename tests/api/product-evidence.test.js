const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const { pool } = require("../../src/db/connection");
const outside = require("../support/outside-services");
const fixture = require("../fixtures/openai-lg-c4.json");

const search = (query) => request(app).post("/api/search").send({ query });
const evidence = (slug = "lg-c4-oled") => request(app).get(`/api/products/${slug}/evidence`);
const report = (patch) => ({ ...JSON.parse(JSON.stringify(fixture.analysis)), ...patch });

const original = { ...config };
afterEach(() => Object.assign(config, original));

describe("Product page evidence from Research Reports", () => {
  test("a Product in a completed report shows its best videos, quotes, pros, cons and warnings", async () => {
    await search("is lg c4 worth it");
    const res = await evidence();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ slug: "lg-c4-oled", researched: true, verified: true });
    expect(res.body.report).toMatchObject({ slug: "is-lg-c4-worth-it", confidence: "high" });
    expect(res.body.videos.map((v) => [v.title, v.channel, v.views, v.url])).toEqual([
      ["LG C4 OLED Review - Worth the Upgrade?", "Fixture Reviews", 150000, "https://www.youtube.com/watch?v=fixture-c4-review"],
      ["LG C4 vs the competition", "Fixture Compare", 42000, "https://www.youtube.com/watch?v=fixture-c4-compare"],
    ]);
    expect(res.body.pros).toEqual([
      { point: "Excellent OLED contrast and gaming features", sources: ["https://www.youtube.com/watch?v=fixture-c4-review"] },
    ]);
    expect(res.body.cons[0].sources).toEqual(["https://www.youtube.com/watch?v=fixture-c4-compare"]);
    expect(res.body.warnings).toEqual([{ warning: "Automatic brightness limiting in bright rooms", severity: "medium" }]);
    expect(res.body.quotes).toEqual([
      {
        text: "Great picture, but watch out for ABL in bright rooms.",
        author: "fixture_user",
        source: "r/OLED_Gaming",
        url: "https://www.reddit.com/r/OLED_Gaming/comments/fixture1/lg_c4_owners_thread/",
      },
    ]);
  });

  test("a quote that does not appear verbatim in the report's sources is not shown", async () => {
    outside.openai.agentStep.useReport(
      report({
        quotes: [
          ...fixture.analysis.quotes,
          { text: "An invented line nobody wrote.", author: "ghost", source: "r/OLED_Gaming", url: "https://www.reddit.com/r/OLED_Gaming/x" },
        ],
      }),
    );
    await search("is lg c4 worth it");
    const res = await evidence();

    expect(res.body.quotes.map((q) => q.text)).toEqual(["Great picture, but watch out for ABL in bright rooms."]);
  });

  test("a Product with no research yet says so and offers to research it", async () => {
    await pool.query("INSERT INTO products (slug, name, normalized_name) VALUES ('sony-a95l', 'Sony A95L', 'sony a95l')");
    const res = await evidence("sony-a95l");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      slug: "sony-a95l",
      researched: false,
      researchQuery: "Sony A95L",
      report: null,
      videos: [],
      quotes: [],
      pros: [],
      cons: [],
      warnings: [],
    });
  });

  test("an unknown Product is a 404", async () => {
    expect((await evidence("nope")).status).toBe(404);
  });

  test("with several reports the newest one is used", async () => {
    await search("is lg c4 worth it");
    outside.openai.agentStep.useReport(
      report({ pros: [{ point: "Newer pro", sources: ["https://www.youtube.com/watch?v=fixture-c4-review"] }] }),
    );
    await search("lg c4 oled review");
    const res = await evidence();

    expect(res.body.report.slug).toBe("lg-c4-oled-review");
    expect(res.body.pros.map((p) => p.point)).toEqual(["Newer pro"]);
  });

  test("a newer report whose claims could not be verified does not replace an older verified one", async () => {
    await search("is lg c4 worth it");
    config.agentMaxSpendUSD = 0.005; // verification is skipped, the report is marked unverified
    await search("lg c4 oled review");
    const res = await evidence();

    expect(res.body.report.slug).toBe("is-lg-c4-worth-it");
    expect(res.body.verified).toBe(true);
  });

  test("when only unverified reports exist the evidence says it is unverified", async () => {
    config.agentMaxSpendUSD = 0.005;
    await search("is lg c4 worth it");
    const res = await evidence();

    expect(res.body).toMatchObject({ researched: true, verified: false });
    expect(res.body.report.slug).toBe("is-lg-c4-worth-it");
  });

  test("reading evidence makes no outside or AI calls", async () => {
    await search("is lg c4 worth it");
    const before = [outside.openai.agentStep, outside.openai.verifyClaims, outside.youtube.search, outside.reddit.search, outside.shopping.searchOffers].map((f) => f.calls.length);
    await evidence();
    const after = [outside.openai.agentStep, outside.openai.verifyClaims, outside.youtube.search, outside.reddit.search, outside.shopping.searchOffers].map((f) => f.calls.length);

    expect(after).toEqual(before);
  });

  test("claims are shown only when the report recommends exactly this Product", async () => {
    outside.openai.agentStep.useReport(
      report({ recommendations: [...fixture.analysis.recommendations, { name: "Samsung S90D OLED", summary: "ok", score: 80 }] }),
    );
    await search("lg c4 vs samsung s90d");
    for (const slug of ["lg-c4-oled", "samsung-s90d-oled"]) {
      const res = await evidence(slug);
      expect(res.body).toMatchObject({ researched: true, hiddenClaims: "multiple_products", pros: [], cons: [], warnings: [] });
      expect(res.body.report.slug).toBe("lg-c4-vs-samsung-s90d");
      expect(res.body.videos.length).toBeGreaterThan(0);
    }
  });

  test("an unverified report shows quotes and videos but no pros, cons or warnings", async () => {
    config.agentMaxSpendUSD = 0.005;
    await search("is lg c4 worth it");
    const res = await evidence();

    expect(res.body).toMatchObject({ verified: false, hiddenClaims: "unverified", pros: [], cons: [], warnings: [] });
    expect(res.body.videos.length).toBeGreaterThan(0);
    expect(res.body.quotes).toHaveLength(1);
  });

  test("a verified single-Product report has no hidden claims", async () => {
    await search("is lg c4 worth it");
    expect((await evidence()).body.hiddenClaims).toBeNull();
  });

  test("a quote must match the source's capitalisation", async () => {
    outside.openai.agentStep.useReport(
      report({
        quotes: [{ ...fixture.analysis.quotes[0], text: "GREAT PICTURE, BUT WATCH OUT FOR ABL IN BRIGHT ROOMS." }],
      }),
    );
    await search("is lg c4 worth it");
    expect((await evidence()).body.quotes).toEqual([]);
  });

  test("a report that did not complete is not evidence", async () => {
    await search("is lg c4 worth it");
    await pool.query("UPDATE queries SET status = 'failed'");
    expect((await evidence()).body).toMatchObject({ researched: false, report: null });
  });
});
