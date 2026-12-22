const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");
const { toolStep, finalStep } = require("../support/agent-steps");
const fixture = require("../fixtures/openai-lg-c4.json");
const { runSearchAgent } = require("../../src/services/agent.service");
const { createSpendTracker } = require("../../src/utils/spend-tracker");

const search = (query) => request(app).post("/api/search").send({ query });
const stats = (path) => request(app).get(`/api/stats/${path}`).set("Authorization", "Bearer test-stats-key");
const analysisWith = (patch) => ({ ...JSON.parse(JSON.stringify(fixture.analysis)), ...patch });
const both = (query) => toolStep([["search_youtube", { query }], ["search_reddit", { query }]]);

const original = { ...config };
afterEach(() => Object.assign(config, original));

async function loggedCost() {
  const res = await stats("logs");
  const rows = res.body.data || res.body;
  return (Array.isArray(rows) ? rows : rows.logs || []).reduce((sum, r) => sum + Number(r.ai_cost || 0), 0);
}

describe("agentic search: the agent's plan", () => {
  test("the agent uses the tools it asks for and the report carries Products with Offers", async () => {
    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(outside.youtube.search.calls).toHaveLength(1);
    expect(outside.reddit.search.calls).toHaveLength(1);
    expect(res.body.products[0]).toMatchObject({ name: "LG C4 OLED" });
    expect(res.body.products[0].offers).toHaveLength(4);
    expect(res.body.metadata.agent).toMatchObject({ stopReason: "completed", stoppedEarly: false, failures: [] });
    expect(res.body.metadata.agent.steps).toBe(2);
    // the Offers lookup happened once, in the agent's tool call, not again when the report was assembled
    expect(outside.shopping.searchOffers.calls).toHaveLength(1);
  });

  test("a comparison Query covers both Products", async () => {
    outside.openai.agentStep.script([
      both("lg c4 vs samsung s90d"),
      toolStep([["lookup_offers", { name: "LG C4 OLED" }], ["lookup_offers", { name: "Samsung S90D OLED" }]]),
      finalStep(analysisWith({
        recommendations: [
          { name: "LG C4 OLED", summary: "Brighter UI.", score: 88 },
          { name: "Samsung S90D OLED", summary: "Great value.", score: 86 },
        ],
      })),
    ]);

    const res = await search("lg c4 vs samsung s90d");

    expect(res.body.products.map((p) => p.name)).toEqual(["LG C4 OLED", "Samsung S90D OLED"]);
  });

  test("the agent is sent back for more evidence when the first sources are thin", async () => {
    outside.youtube.search.use(async () => [require("../fixtures/youtube-lg-c4.json")[0]]);
    outside.reddit.search.use(async () => []);
    outside.openai.agentStep.script([
      both("is lg c4 worth it"),
      finalStep(),
      toolStep([["search_youtube", { query: "lg c4 long term review" }], ["search_reddit", { query: "lg c4 owners" }]]),
      finalStep(),
    ]);
    outside.reddit.search.use(async (q) => (q === "lg c4 owners" ? require("../fixtures/reddit-lg-c4.json") : []));

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(outside.youtube.search.calls.map((c) => c[0])).toContain("lg c4 long term review");
    expect(res.body.metadata.sourceCount).toBe(2);
    expect(res.body.sources.reddit).toHaveLength(1);
    expect(res.body.metadata.agent.thinEvidence).toBe(true);
  });

  test("a non-product Query has no Products or Offers, even if the agent proposes some", async () => {
    outside.openai.agentStep.script([both("my tv is not working"), finalStep()]);

    const res = await search("my tv is not working");

    expect(res.status).toBe(200);
    expect(res.body.products).toEqual([]);
    expect(outside.shopping.searchOffers.calls).toHaveLength(0);
    const tools = outside.openai.agentStep.calls[0][0].tools.map((t) => t.function.name);
    expect(tools).not.toContain("lookup_offers");
  });
});

describe("agentic search: partial results", () => {
  test("a failing source tool is noted in the report metadata and the report still comes back", async () => {
    outside.youtube.search.fail("YouTube is down");

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.sources.youtube).toEqual([]);
    expect(res.body.metadata.agent.failures).toEqual([
      expect.objectContaining({ tool: "search_youtube", error: "YouTube is down" }),
    ]);
  });

  test("an aggregator outage is noted and the Product has no Offers", async () => {
    outside.shopping.searchOffers.fail("aggregator down");

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.products[0].offers).toEqual([]);
    expect(res.body.metadata.agent.failures.map((f) => f.tool)).toContain("shopping_aggregator");
  });

  test("when no source returns anything the search fails instead of inventing a report", async () => {
    outside.youtube.search.fail();
    outside.reddit.search.fail();

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(502);
  });
});

describe("agentic search: verification", () => {
  test("claims the evidence does not support are removed from the report", async () => {
    outside.openai.verifyClaims.use(async (claims, evidence, options) => {
      options.onUsage({ model: "gpt-4o-fixture", tokens_input: 1, tokens_output: 1, ai_cost: 0.001 });
      return claims.map((c) => ({ id: c.id, supported: c.id !== "con:0" }));
    });

    const res = await search("is lg c4 worth it");

    expect(res.body.cons).toEqual([]);
    expect(res.body.pros).toHaveLength(1);
    expect(res.body.metadata.agent.verification).toMatchObject({ status: "checked", checked: 3, dropped: 1 });
    expect(outside.openai.verifyClaims.calls[0][1].map((s) => s.url)).toContain("https://www.youtube.com/watch?v=fixture-c4-review");
  });

  test("a verification outage keeps the report and is noted", async () => {
    outside.openai.verifyClaims.fail("openai down");

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.pros).toHaveLength(1);
    expect(res.body.metadata.agent.verification.status).toBe("failed");
    expect(res.body.metadata.agent.failures.map((f) => f.tool)).toContain("verify_claims");
  });
});

describe("agentic search: unchecked reports", () => {
  const dubious = () => analysisWith({
    pros: [
      { point: "Cites a gathered source", sources: ["https://www.youtube.com/watch?v=fixture-c4-review"] },
      { point: "Cites nothing we gathered", sources: ["https://invented.example.com/x"] },
    ],
    cons: [{ point: "No source at all", sources: [] }],
    quotes: [
      { text: "this sentence is not in any gathered source", author: "a", source: "r/x", url: "https://www.reddit.com/r/x" },
    ],
  });

  test("a failed verification call still records the spend it incurred", async () => {
    outside.openai.verifyClaims.use(async (claims, evidence, options) => {
      options.onUsage({ model: "gpt-4o-fixture", tokens_input: 5, tokens_output: 1, ai_cost: 0.02 });
      throw new Error("unparseable reply");
    });

    await search("is lg c4 worth it");

    expect(await loggedCost()).toBeCloseTo(0.002 + 0.0065 + 0.02 + 0.0004, 6);
  });

  test("when the per-search cap skips verification, only claims tied to gathered evidence ship", async () => {
    config.agentMaxSpendUSD = 0.005;
    outside.openai.agentStep.useReport(dubious());

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(outside.openai.verifyClaims.calls).toHaveLength(0);
    expect(res.body.metadata.agent.verification).toMatchObject({ status: "skipped", reason: "spend_cap", unverified: true, dropped: 3 });
    expect(res.body.pros.map((p) => p.point)).toEqual(["Cites a gathered source"]);
    expect(res.body.cons).toEqual([]);
    expect(res.body.quotes).toEqual([]);
  });

  test("a quote that appears verbatim in a gathered source is kept even when verification is skipped", async () => {
    config.agentMaxSpendUSD = 0.005;
    const reddit = require("../fixtures/reddit-lg-c4.json");
    const post = (Array.isArray(reddit) ? reddit : reddit.posts || [])[0];
    const sentence = String(post.text || post.selftext || post.body || "").split(/(?<=[.!?])\s/)[0];
    expect(sentence.length).toBeGreaterThan(10);
    outside.openai.agentStep.useReport(analysisWith({
      quotes: [{ text: sentence, author: "a", source: "r/OLED_Gaming", url: post.url || "https://www.reddit.com/r/OLED_Gaming" }],
    }));

    const res = await search("is lg c4 worth it");

    expect(res.body.metadata.agent.verification.status).toBe("skipped");
    expect(res.body.quotes).toHaveLength(1);
  });

  test("a verification outage applies the same deterministic check", async () => {
    outside.openai.verifyClaims.fail("openai down");
    outside.openai.agentStep.useReport(dubious());

    const res = await search("is lg c4 worth it");

    expect(res.body.metadata.agent.verification).toMatchObject({ status: "failed", unverified: true, dropped: 3 });
    expect(res.body.pros.map((p) => p.point)).toEqual(["Cites a gathered source"]);
  });

  test("Product matching after the loop is skipped, and the report says so, once the per-search cap is reached", async () => {
    config.agentMaxSpendUSD = 0.005;
    // The agent never looked the Offers up itself: they are fetched after the loop, past the cap
    outside.openai.agentStep.script([{ ...both("lg c4"), usage: { model: "gpt-4o-fixture", tokens_input: 1, tokens_output: 1, ai_cost: 0.003 } }, finalStep(undefined, { cost: 0.003 })]);

    const res = await search("is lg c4 worth it");

    expect(outside.openai.matchOffers.calls).toHaveLength(0);
    expect(res.body.metadata.agent).toMatchObject({ matchingSkipped: true });
    expect(res.body.metadata.agent.note).toMatch(/matching was skipped/);
    // Offers settled by model number or GTIN still show; the unsure ones are left out
    expect(res.body.products[0].offers).toHaveLength(4);
  });
});

describe("agentic search: step and spend caps", () => {
  const endless = () => outside.openai.agentStep.use(async ({ forceFinal }) =>
    forceFinal ? JSON.parse(JSON.stringify(finalStep())) : JSON.parse(JSON.stringify(both("lg c4"))));

  test("the step cap stops the search and the report says so", async () => {
    config.agentMaxSteps = 2;
    endless();

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.metadata.agent).toMatchObject({ stopReason: "step_cap", stoppedEarly: true, steps: 2 });
    expect(res.body.metadata.agent.note).toMatch(/step limit/);
    expect(res.body.summary.verdict).toBeTruthy();
    expect(outside.youtube.search.calls).toHaveLength(2);
  });

  test("the per-search spend cap stops the search and the report says so", async () => {
    config.agentMaxSpendUSD = 0.1;
    outside.openai.agentStep.use(async ({ forceFinal }) =>
      JSON.parse(JSON.stringify(forceFinal ? finalStep() : toolStep([["search_youtube", { query: "lg c4" }]], { cost: 0.06 }))));

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.metadata.agent).toMatchObject({ stopReason: "spend_cap", stoppedEarly: true, steps: 2 });
    expect(res.body.metadata.agent.note).toMatch(/spend limit/);
  });

  test("a report that stopped at a cap keeps the note when opened from the saved report", async () => {
    config.agentMaxSteps = 1;
    endless();
    await search("is lg c4 worth it");

    const res = await request(app).get("/api/search/is-lg-c4-worth-it");

    expect(res.body.metadata.cached).toBe(true);
    expect(res.body.metadata.agent.stopReason).toBe("step_cap");
  });
});

describe("agentic search: budgets", () => {
  test("every AI call of a search is recorded in the search log, including Product matching", async () => {
    const res = await search("is lg c4 worth it");
    expect(res.status).toBe(200);

    // 2 tool steps (0.001 each) + final (0.0065) + verification (0.001) + matching (0.0004 per Product)
    expect(await loggedCost()).toBeCloseTo(0.002 + 0.0065 + 0.001 + 0.0004, 6);
    expect(outside.openai.matchOffers.calls).toHaveLength(1);
  });

  test("the spend of a failed search is still recorded", async () => {
    outside.openai.agentStep.script([both("is lg c4 worth it"), { message: { role: "assistant", content: "nonsense" }, usage: { ai_cost: 0.01 } }, { message: { role: "assistant", content: "still nonsense" }, usage: { ai_cost: 0.01 } }]);

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(503);
    expect(await loggedCost()).toBeCloseTo(0.021, 6);
  });

  test("a search is rejected with a distinct budget error when the daily budget is used up", async () => {
    await search("is lg c4 worth it");
    config.dailyBudgetUSD = 0.005;
    outside.openai.agentStep.reset();

    const res = await search("lg c3 vs lg c4");

    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: "budget_exceeded", period: "daily", error: "Budget Exceeded" });
    expect(res.body.message).toMatch(/Daily/);
    expect(outside.openai.agentStep.calls).toHaveLength(0);
  });

  test("a search is rejected with the same error when the monthly budget is used up", async () => {
    await search("is lg c4 worth it");
    config.monthlyBudgetUSD = 0.005;

    const res = await search("lg c3 vs lg c4");

    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: "budget_exceeded", period: "monthly" });
  });

  test("the daily budget is re-checked between steps and stops a running search", async () => {
    config.dailyBudgetUSD = 0.05;
    outside.openai.agentStep.script([
      toolStep([["search_youtube", { query: "lg c4" }], ["search_reddit", { query: "lg c4" }]], { cost: 0.06 }),
      finalStep(),
    ]);

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.metadata.agent).toMatchObject({ stopReason: "budget_exhausted", budgetPeriod: "daily", steps: 1 });
  });

  test("a cached Query is served without the agent and without any budget check", async () => {
    await search("is lg c4 worth it");
    config.dailyBudgetUSD = 0.0001;
    const calls = outside.openai.agentStep.calls.length;

    const res = await search("is lg c4 worth it");

    expect(res.status).toBe(200);
    expect(res.body.metadata.cached).toBe(true);
    expect(outside.openai.agentStep.calls).toHaveLength(calls);
  });
});

describe("agentic search: progress hook", () => {
  test("onProgress receives plain events in order and a throwing hook does not break the search", async () => {
    const events = [];
    const run = (onProgress) =>
      runSearchAgent({ query: "is lg c4 worth it", queryType: "product", spend: createSpendTracker(), onProgress });

    const result = await run((e) => { events.push(e); throw new Error("hook bug"); });

    expect(result.analysis.summary.verdict).toBeTruthy();
    const milestones = events.map((e) => e.type).filter((t) => ["started", "step", "verification", "products", "completed"].includes(t));
    expect(milestones).toEqual(["started", "step", "step", "verification", "products", "completed"]);
    expect(events[0]).toMatchObject({ type: "started", queryType: "product", maxSteps: config.agentMaxSteps });
    expect(events.find((e) => e.type === "tool_call")).toMatchObject({ step: 1, tool: "search_youtube", arguments: { query: "is lg c4 worth it" } });
    expect(events.at(-1)).toMatchObject({ type: "completed", stopReason: "completed" });
    expect(() => JSON.stringify(events)).not.toThrow();
  });
});
