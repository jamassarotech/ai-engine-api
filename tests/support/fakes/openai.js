const { createFake } = require("./create-fake");
const completion = require("../../fixtures/openai-lg-c4.json");
const { normalizeModelName } = require("../../../src/providers/shopping.normalize");

const clone = (value) => JSON.parse(JSON.stringify(value));

/**
 * Scripted fakes for OpenAI tool calling. The agent provider function returns what the OpenAI
 * API returns: an assistant message that either requests tool calls or carries the final report
 * as JSON, plus usage. Build such messages with the helpers below.
 */
const { toolStep, finalStep } = require("../agent-steps");

const hasToolResult = (messages, tool) =>
  messages.some((m) => m.role === "assistant" && (m.tool_calls || []).some((c) => c.function.name === tool));

// Default plan: search YouTube and Reddit, look up Offers for the Products it will recommend,
// then answer. Works for any message history because it only looks at what was already done.
async function defaultAgentStep({ messages, tools }, analysis = completion.analysis) {
  const query = (/Query: "(.*)"/.exec(messages[0].content) || [])[1] || "";
  if (!hasToolResult(messages, "search_youtube")) {
    return toolStep([["search_youtube", { query }], ["search_reddit", { query }]]);
  }
  const canLookUp = tools.some((t) => t.function.name === "lookup_offers");
  if (canLookUp && !hasToolResult(messages, "lookup_offers")) {
    return toolStep(analysis.recommendations.map((r) => ["lookup_offers", { name: r.name }]));
  }
  return finalStep(analysis);
}

const agentStep = createFake((args) => defaultAgentStep(args));

/** agentStep.useReport(analysis): the default plan, but the final report is `analysis`. */
agentStep.useReport = (analysis) => agentStep.use((args) => defaultAgentStep(args, JSON.parse(JSON.stringify(analysis))));

/**
 * agentStep.script([toolStep(...), toolStep(...), finalStep(...)]) plays those steps in order;
 * asking for a step beyond the script fails the test loudly.
 */
agentStep.script = (steps) => {
  let next = 0;
  agentStep.use(async () => {
    if (next >= steps.length) throw new Error(`agent script exhausted after ${steps.length} steps`);
    return clone(steps[next++]);
  });
};

// Radar: the default model restates the item's first sentence, quotes nothing, cites the item URL,
// and the verification step finds nothing wrong. Tests override these to misbehave.
// Every fake reports a small usage through options.onUsage, like the real provider does.
const firstSentence = (item) => (item.text.split(/(?<=\.)\s/)[0] || item.title).trim();
const RADAR_USAGE = { model: "gpt-4o-mini-fixture", tokens_input: 100, tokens_output: 10, ai_cost: 0.0004 };
const reportUsage = (options) => { if (options && options.onUsage) options.onUsage({ ...RADAR_USAGE }); };

module.exports = {
  writeRadarEntry: createFake(async (item, source, options) => {
    reportUsage(options);
    return { summary: firstSentence(item), quote: null, sourceUrl: item.url, brand: null };
  }),
  verifyRadarSummary: createFake(async (summary, item, options) => {
    reportUsage(options);
    return { addsClaims: false, unsupported: [] };
  }),
  // Default merge confirmation: the model agrees the candidate is the same story.
  confirmRadarDuplicate: createFake(async (item, entry, options) => {
    reportUsage(options);
    return { sameStory: true };
  }),
  agentStep,
  // Default verification: every claim is supported.
  verifyClaims: createFake(async (claims, evidence, options = {}) => {
    if (options.onUsage) options.onUsage({ model: "gpt-4o-fixture", tokens_input: 200, tokens_output: 20, ai_cost: 0.001 });
    return claims.map((c) => ({ id: c.id, supported: true }));
  }),
  // Product matching: the default agent is sure only of Offers titled exactly like the Product.
  matchOffers: createFake(async (product, offers, options = {}) => {
    if (options.onUsage) options.onUsage({ model: "gpt-4o-mini-fixture", tokens_input: 100, tokens_output: 10, ai_cost: 0.0004 });
    return offers.map((o, index) => ({
      index,
      confidence: normalizeModelName(o.title) === normalizeModelName(product.name) ? 0.95 : 0.1,
    }));
  }),
};
