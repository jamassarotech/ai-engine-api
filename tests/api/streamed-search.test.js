const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");
const { toolStep, finalStep } = require("../support/agent-steps");

const SITE = "https://deal-advisor.example.app";

/** POST /api/search/stream and parse the Server-Sent Events body into [{ event, data }] */
async function stream(body, headers = {}) {
  const req = request(app)
    .post("/api/search/stream")
    .set(headers)
    .buffer(true)
    .parse((res, done) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => done(null, text));
    })
    .send(body);
  const res = await req;
  const raw = typeof res.body === "string" ? res.body : "";
  const events = raw
    .split("\n\n")
    .filter((block) => block.trim() && !block.startsWith(":"))
    .map((block) => {
      const lines = block.split("\n");
      const event = lines.find((l) => l.startsWith("event: ")).slice(7);
      const data = JSON.parse(lines.filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n"));
      return { event, data };
    });
  return { res, events, names: events.map((e) => e.event) };
}

const both = (query) => toolStep([["search_youtube", { query }], ["search_reddit", { query }]]);
const original = { ...config };
afterEach(() => Object.assign(config, original));

describe("streamed search", () => {
  test("streams the agent's progress in order and ends with the full report", async () => {
    const { res, events, names } = await stream({ query: "is lg c4 worth it" });

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/event-stream/);
    const milestones = names.filter((n) => ["started", "step", "verification", "products", "completed", "report"].includes(n));
    expect(milestones).toEqual(["started", "step", "step", "verification", "products", "completed", "report"]);
    expect(events[0].data).toMatchObject({ type: "started", queryType: "product", maxSteps: config.agentMaxSteps });
    expect(events.find((e) => e.event === "tool_call").data).toMatchObject({ tool: "search_youtube" });
    expect(events.find((e) => e.event === "evidence").data).toMatchObject({ youtube: expect.any(Number), reddit: expect.any(Number) });
    expect(names.at(-1)).toBe("report");
  });

  test("the final report has the same shape as the non-streaming report, and a re-read of it matches", async () => {
    const { events } = await stream({ query: "is lg c4 worth it" });
    const final = events.at(-1).data;

    const fresh = await request(app).post("/api/search").send({ query: "lg c4 review" });
    const saved = await request(app).get(`/api/search/${final.query ? "is-lg-c4-worth-it" : ""}`);

    expect(fresh.status).toBe(200);
    expect(final.metadata.cached).toBe(false);
    expect(Object.keys(final).sort()).toEqual(Object.keys(fresh.body).sort());
    expect(Object.keys(final.metadata).sort()).toEqual(Object.keys(fresh.body.metadata).sort());
    expect(final.products.map((p) => Object.keys(p).sort())).toEqual(fresh.body.products.map((p) => Object.keys(p).sort()));
    expect(final.pros).toEqual(fresh.body.pros);
    expect(final.summary).toEqual(fresh.body.summary);
    expect(saved.status).toBe(200);
    expect(saved.body.summary).toEqual(final.summary);
  });

  test("an already-cached Query streams one completed event and the report, quickly", async () => {
    await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    const agentCalls = outside.openai.agentStep.calls.length;

    const started = Date.now();
    const { events, names } = await stream({ query: "is lg c4 worth it" });

    expect(Date.now() - started).toBeLessThan(1000);
    expect(names).toEqual(["completed", "report"]);
    expect(events[0].data).toMatchObject({ type: "completed", stopReason: "cached", cached: true });
    expect(events[1].data.metadata.cached).toBe(true);
    expect(outside.openai.agentStep.calls).toHaveLength(agentCalls);
  });

  test("a search that hits its step cap says so before the final report", async () => {
    config.agentMaxSteps = 1;
    outside.openai.agentStep.script([both("is lg c4 worth it"), finalStep()]);

    const { events, names } = await stream({ query: "is lg c4 worth it" });

    expect(names).toContain("stopped");
    expect(events.find((e) => e.event === "stopped").data).toMatchObject({ reason: "step_cap" });
    expect(names.at(-1)).toBe("report");
    expect(events.at(-1).data.metadata.agent).toMatchObject({ stopReason: "step_cap", stoppedEarly: true });
  });

  test("a search stopped by the budget mid-way ends with the report and a budget_exhausted stop", async () => {
    config.dailyBudgetUSD = 0.05;
    outside.openai.agentStep.script([
      toolStep([["search_youtube", { query: "lg c4" }], ["search_reddit", { query: "lg c4" }]], { cost: 0.06 }),
      finalStep(),
    ]);

    const { events } = await stream({ query: "is lg c4 worth it" });

    expect(events.find((e) => e.event === "stopped").data).toMatchObject({ reason: "budget_exhausted" });
    expect(events.at(-1).event).toBe("report");
  });

  test("a failed search ends with an error event", async () => {
    outside.youtube.search.fail();
    outside.reddit.search.fail();

    const { res, events } = await stream({ query: "is lg c4 worth it" });

    expect(res.status).toBe(200);
    expect(events.at(-1).event).toBe("error");
    expect(events.at(-1).data).toMatchObject({ status: 502, message: expect.any(String) });
    expect(events.map((e) => e.event)).not.toContain("report");
  });

  test("an exhausted budget ends the stream with the stable budget_exceeded code", async () => {
    await request(app).post("/api/search").send({ query: "is lg c4 worth it" });
    config.dailyBudgetUSD = 0.005;

    const { res, events } = await stream({ query: "lg c3 vs lg c4" });

    expect(res.status).toBe(200);
    expect(events.at(-1)).toEqual({
      event: "error",
      data: expect.objectContaining({ code: "budget_exceeded", period: "daily", status: 429, message: expect.stringMatching(/Daily/) }),
    });
  });

  test("a request that is not valid gets a plain JSON error, not a stream", async () => {
    const res = await request(app).post("/api/search/stream").send({});

    expect(res.status).toBe(400);
    expect(res.headers["content-type"]).toMatch(/json/);
  });

  test("works from the Deal Advisor site (CORS) and is refused from other origins", async () => {
    const preflight = await request(app)
      .options("/api/search/stream")
      .set("Origin", SITE)
      .set("Access-Control-Request-Method", "POST");
    const allowed = await stream({ query: "is lg c4 worth it" }, { Origin: SITE });
    const refused = await request(app).post("/api/search/stream").set("Origin", "https://evil.example.com").send({ query: "is lg c4 worth it" });

    expect(preflight.status).toBe(204);
    expect(allowed.res.headers["access-control-allow-origin"]).toBe(SITE);
    expect(allowed.names.at(-1)).toBe("report");
    expect(refused.status).toBe(403);
  });

  test("an invalid userId is refused", async () => {
    const res = await request(app).post("/api/search/stream").send({ query: "is lg c4 worth it", userId: "not-a-uuid" });

    expect(res.status).toBe(400);
  });
});
