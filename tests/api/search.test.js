const request = require("supertest");
const app = require("../../src/app");
const outside = require("../support/outside-services");

const search = (query) => request(app).post("/api/search").send({ query });

describe("POST /api/search", () => {
  test("a Query returns a Research Report built from the outside-service fixtures", async () => {
    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.summary.verdict).toBe("The LG C4 is a strong OLED buy at its current price.");
    expect(res.body.metadata).toMatchObject({ cached: false, confidence: "high", sourceCount: 3 });
    expect(res.body.sources.youtube).toHaveLength(2);
    expect(res.body.sources.reddit).toHaveLength(1);
    expect(res.body.pros[0].point).toMatch(/OLED/);
  });

  test("a repeated Query is served from the database without calling the AI again", async () => {
    const first = await search("is lg c4 worth it");
    const agentCallsAfterFirst = outside.openai.agentStep.calls.length;
    const second = await search("is lg c4 worth it");

    expect(first.body.metadata.cached).toBe(false);
    expect(agentCallsAfterFirst).toBeGreaterThan(0);
    expect(second.status).toBe(200);
    expect(second.body.metadata.cached).toBe(true);
    expect(second.body.summary).toEqual(first.body.summary);
    expect(second.body.sources.youtube).toHaveLength(2);
    expect(outside.openai.agentStep.calls).toHaveLength(agentCallsAfterFirst);
    expect(outside.openai.verifyClaims.calls).toHaveLength(1);
    expect(outside.youtube.search.calls).toHaveLength(1);
    expect(outside.reddit.search.calls).toHaveLength(1);
  });

  test("a cached Research Report can be opened again by its slug", async () => {
    await search("is lg c4 worth it");
    const res = await request(app).get("/api/search/is-lg-c4-worth-it");

    expect(res.status).toBe(200);
    expect(res.body.metadata.cached).toBe(true);
    expect(res.body.summary.verdict).toMatch(/LG C4/);
  });

  test("a failing source still produces a partial report", async () => {
    outside.youtube.search.fail("YouTube is down");

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.sources.youtube).toEqual([]);
    expect(res.body.sources.reddit).toHaveLength(1);
    expect(res.body.metadata.sourceCount).toBe(1);
    expect(res.body.summary.verdict).toBeTruthy();
  });

  test("when every source fails the search reports an error instead of a report", async () => {
    outside.youtube.search.fail();
    outside.reddit.search.fail();

    const res = await search("is lg c4 worth it");

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.error).toBeTruthy();
  });
});

describe("cache window and the host time zone", () => {
  const { pool } = require("../../src/db/connection");

  test("the suite runs on a host that is not on UTC", () => {
    expect(new Date().getTimezoneOffset()).not.toBe(0);
  });

  test("a Research Report 20 hours old is still served from the cache, one 25 hours old is researched again", async () => {
    await request(app).post("/api/search").send({ query: "is lg c4 worth it" });

    await pool.query("UPDATE query_results SET generated_at = generated_at - INTERVAL '20 hours'");
    const fresh = await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    expect(fresh.body.metadata.cached).toBe(true);

    await pool.query("UPDATE query_results SET generated_at = generated_at - INTERVAL '5 hours'");
    const stale = await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    expect(stale.body.metadata.cached).toBe(false);
  });

  test("a Query re-researched on day 2 is served from the cache a few hours later", async () => {
    await request(app).post("/api/search").send({ query: "is lg c4 worth it" });

    await pool.query("UPDATE queries SET created_at = created_at - INTERVAL '30 hours'");
    await pool.query("UPDATE query_results SET generated_at = generated_at - INTERVAL '30 hours'");
    const again = await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    expect(again.body.metadata.cached).toBe(false);

    await pool.query("UPDATE queries SET created_at = created_at - INTERVAL '3 hours'");
    await pool.query("UPDATE query_results SET generated_at = generated_at - INTERVAL '3 hours'");
    const later = await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    expect(later.body.metadata.cached).toBe(true);
    const calls = outside.openai.agentStep.calls.length;
    await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    expect(outside.openai.agentStep.calls).toHaveLength(calls);
  });

  test("a Query whose newest Research Report is older than the window is researched again", async () => {
    await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    await pool.query("UPDATE query_results SET generated_at = generated_at - INTERVAL '25 hours'");
    const res = await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    expect(res.body.metadata.cached).toBe(false);
  });
});
