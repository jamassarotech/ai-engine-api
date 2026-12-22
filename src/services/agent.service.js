const youtubeProvider = require("../providers/youtube.provider");
const redditProvider = require("../providers/reddit.provider");
const openaiProvider = require("../providers/openai.provider");
const costMonitorService = require("./cost-monitor.service");
const productService = require("./product.service");
const config = require("../config");
const logger = require("../utils/logger");
const { aiAnalysisSchema } = require("../utils/schemas");
const { ProviderError, AIError } = require("../utils/errors");
const { STOP_REASONS } = require("../utils/constants");

/**
 * Agent Service
 * A tool-using agent plans the research for one Query: it searches YouTube and Reddit, looks up
 * Offers and resolves Products, writes the report and has every claim checked against the
 * evidence it gathered.
 *
 * Limits (all from config): `agentMaxSteps` tool-using steps and `agentMaxSpendUSD` of AI spend
 * per search, plus the daily and monthly budgets, re-checked between steps. When a limit is
 * reached the agent stops gathering and still writes the report from what it has (that closing
 * write-up is not counted as a step); the stop reason is returned in `metadata.agent`.
 *
 * Progress hook: `runSearchAgent({ onProgress })` calls `onProgress(event)` with plain objects.
 * It is optional, synchronous-friendly, and an error thrown by it is ignored. Events:
 *   { type: "started",      query, queryType, maxSteps, maxSpendUSD }
 *   { type: "step",         step, maxSteps }                       a model step with tool calls begins
 *   { type: "tool_call",    step, tool, arguments }
 *   { type: "tool_result",  step, tool, ok, summary }              summary: short text; on failure the error
 *   { type: "evidence",     sourceCount, youtube, reddit }         after sources were added
 *   { type: "thin_evidence", sourceCount, minSources }             the agent is sent back for more
 *   { type: "stopped",      reason, note }   reason: "step_cap" | "spend_cap" | "budget_exhausted"
 *   { type: "verification", status, checked, dropped }             status: "checked" | "skipped" | "failed"
 *                                                                  (skipped/failed: only claims tied to gathered evidence ship)
 *   { type: "products",     count }                                Products and Offers resolved
 *   { type: "completed",    steps, spendUSD, stopReason }
 */

const MAX_TOOL_CALLS_PER_STEP = 4;
const NON_PRODUCT_TYPES = new Set(["troubleshooting"]);

const SEARCH_PARAMS = {
  type: "object",
  properties: { query: { type: "string", description: "Search terms" } },
  required: ["query"],
};
const PRODUCT_PARAMS = {
  type: "object",
  properties: { name: { type: "string", description: "Exact Product model name, e.g. 'LG C4 OLED 65'" } },
  required: ["name"],
};

const SOURCE_TOOLS = [
  { type: "function", function: { name: "search_youtube", description: "Search YouTube videos (reviews, comparisons).", parameters: SEARCH_PARAMS } },
  { type: "function", function: { name: "search_reddit", description: "Search Reddit discussions (owner opinions).", parameters: SEARCH_PARAMS } },
];
const PRODUCT_TOOLS = [
  { type: "function", function: { name: "resolve_product", description: "Resolve a Product by name; returns its identity and the Offers already known.", parameters: PRODUCT_PARAMS } },
  { type: "function", function: { name: "lookup_offers", description: "Look up the Vendors selling a Product and their current Offers (price, availability).", parameters: PRODUCT_PARAMS } },
];

function emitter(onProgress) {
  return (event) => {
    if (!onProgress) return;
    try {
      onProgress(event);
    } catch (error) {
      logger.warn("onProgress hook threw", { error: error.message });
    }
  };
}

function describeSource(index, s) {
  const text = (s.text || "").slice(0, 300).replace(/\s+/g, " ");
  return `[${index}] ${s.source_type} | ${s.title} | ${s.url}\n${text}`;
}

function parseAnalysis(content) {
  try {
    return aiAnalysisSchema.parse(JSON.parse(content));
  } catch (error) {
    return null;
  }
}

/**
 * Run the agent for one Query.
 * @param {Object} params
 * @param {string} params.query - Normalized Query
 * @param {string} params.queryType - product | comparison | best | troubleshooting | general
 * @param {Object} params.spend - Spend tracker (utils/spend-tracker); every AI call is added to it
 * @param {Function} [params.onProgress] - Optional progress hook, see the event list above
 * @returns {Promise<{query, analysis, sources: {youtube, reddit, all}, products, metadata}>}
 */
async function runSearchAgent({ query, queryType, spend, onProgress }) {
  const emit = emitter(onProgress);
  const maxSteps = config.agentMaxSteps;
  const maxSpend = config.agentMaxSpendUSD;
  const minSources = config.agentMinSources;
  const productsEnabled = !NON_PRODUCT_TYPES.has(queryType);
  const tools = productsEnabled ? [...SOURCE_TOOLS, ...PRODUCT_TOOLS] : SOURCE_TOOLS;

  const sourcesByUrl = new Map();
  const failures = [];
  const refreshed = new Map();
  let matchingSkipped = false;
  const hooks = {
    onUsage: (usage) => spend.add(usage),
    onFailure: (failure) => failures.push(failure),
    // Offer matching is AI spend too: it stops at the per-search cap and at the daily/monthly budgets
    canSpend: async () => {
      const ok = spend.cost < maxSpend && (await costMonitorService.authorizeRequest(spend.cost)).authorized;
      if (!ok) matchingSkipped = true;
      return ok;
    },
    refreshed,
  };
  let step = 0;

  const sourceList = () => [...sourcesByUrl.values()];
  const addSources = (found) => {
    for (const s of found) if (s.url && !sourcesByUrl.has(s.url)) sourcesByUrl.set(s.url, s);
    const all = sourceList();
    emit({
      type: "evidence",
      sourceCount: all.length,
      youtube: all.filter((s) => s.source_type === "youtube").length,
      reddit: all.filter((s) => s.source_type === "reddit").length,
    });
  };
  const resultsText = (found) => {
    const urls = sourceList().map((s) => s.url);
    return found.length === 0
      ? "No results."
      : found.map((s) => describeSource(urls.indexOf(s.url) + 1, s)).join("\n---\n");
  };

  const handlers = {
    async search_youtube({ query: q }) {
      const found = await youtubeProvider.search(q, config.maxYoutubeResults || 8);
      addSources(found);
      return { text: resultsText(found), summary: `${found.length} videos` };
    },
    async search_reddit({ query: q }) {
      const found = await redditProvider.search(q, config.maxRedditResults || 5);
      addSources(found);
      return { text: resultsText(found), summary: `${found.length} Reddit posts` };
    },
    async resolve_product({ name }) {
      const product = await productService.findProductByName({ name }, query);
      return { text: JSON.stringify(product), summary: product.name };
    },
    async lookup_offers({ name }) {
      const row = await productService.lookupOffers({ name }, query, hooks);
      const product = await productService.describeProduct(row);
      const offers = product.offers.map((o) => ({ vendor: o.vendor, price: o.price, currency: o.currency, availability: o.availability }));
      return { text: JSON.stringify({ product: product.name, offers }), summary: `${offers.length} Offers from ${new Set(offers.map((o) => o.vendor)).size} Vendors` };
    },
  };

  async function runTool(call) {
    const name = call.function?.name;
    let args;
    try {
      args = JSON.parse(call.function?.arguments || "{}");
    } catch (error) {
      args = null;
    }
    const allowed = tools.some((t) => t.function.name === name);
    const arg = args && (args.query ?? args.name);
    let content;
    if (!allowed || !handlers[name]) {
      content = `Error: unknown tool "${name}"`;
      emit({ type: "tool_result", step, tool: name, ok: false, summary: content });
    } else if (typeof arg !== "string" || arg.trim() === "") {
      content = "Error: missing or invalid arguments";
      emit({ type: "tool_result", step, tool: name, ok: false, summary: content });
    } else {
      emit({ type: "tool_call", step, tool: name, arguments: args });
      try {
        const out = await handlers[name](args);
        content = out.text;
        emit({ type: "tool_result", step, tool: name, ok: true, summary: out.summary });
      } catch (error) {
        failures.push({ tool: name, error: error.message, step });
        content = `Error: ${name} failed (${error.message}). Continue with the evidence you have.`;
        emit({ type: "tool_result", step, tool: name, ok: false, summary: error.message });
      }
    }
    return { role: "tool", tool_call_id: call.id, content };
  }

  async function limitReached() {
    if (step >= maxSteps) return { reason: STOP_REASONS.STEP_CAP, note: `Stopped at the step limit (${maxSteps} steps); the report uses the evidence gathered so far.` };
    if (spend.cost >= maxSpend) return { reason: STOP_REASONS.SPEND_CAP, note: `Stopped at the per-search spend limit ($${maxSpend}); the report uses the evidence gathered so far.` };
    if (step > 0) {
      const auth = await costMonitorService.authorizeRequest(spend.cost);
      if (!auth.authorized) {
        const period = String(auth.reason || "").startsWith("monthly") ? "monthly" : "daily";
        return { reason: STOP_REASONS.BUDGET_EXHAUSTED, period, note: `Stopped because the ${period} AI budget ran out; the report uses the evidence gathered so far.` };
      }
    }
    return null;
  }

  emit({ type: "started", query, queryType, maxSteps, maxSpendUSD: maxSpend });

  const messages = [{ role: "user", content: `Query: "${query}"\nQuery type hint: ${queryType}` }];
  let stop = null;
  let analysis = null;
  let nudged = false;
  let thinEvidence = false;
  let malformed = false;

  while (!analysis) {
    if (!stop) {
      stop = await limitReached();
      if (stop) {
        emit({ type: "stopped", reason: stop.reason, note: stop.note });
        messages.push({ role: "user", content: "Stop researching now. Write the final report from the evidence gathered so far." });
      }
    }
    const result = await openaiProvider.agentStep({ messages, tools, forceFinal: Boolean(stop) });
    spend.add(result.usage);
    const message = result.message;
    messages.push(message);

    const calls = message.tool_calls || [];
    if (calls.length > 0 && !stop) {
      step += 1;
      emit({ type: "step", step, maxSteps });
      const results = await Promise.all(calls.slice(0, MAX_TOOL_CALLS_PER_STEP).map(runTool));
      for (const extra of calls.slice(MAX_TOOL_CALLS_PER_STEP)) {
        results.push({ role: "tool", tool_call_id: extra.id, content: "Error: too many tool calls in one step" });
      }
      messages.push(...results);
      continue;
    }

    analysis = parseAnalysis(message.content || "");
    if (!analysis) {
      if (malformed) throw new AIError("AI response does not match expected format");
      malformed = true;
      messages.push({ role: "user", content: "That was not a valid report. Reply with the final report as JSON matching the schema." });
      continue;
    }

    if (sourcesByUrl.size < minSources && !nudged && !stop && step < maxSteps) {
      nudged = true;
      thinEvidence = true;
      emit({ type: "thin_evidence", sourceCount: sourcesByUrl.size, minSources });
      messages.push({ role: "user", content: `Only ${sourcesByUrl.size} sources so far; that is thin. Search again with different terms on YouTube and Reddit before answering.` });
      analysis = null;
    }
  }

  const all = sourceList();
  if (all.length === 0) throw new ProviderError("No sources found for query");
  thinEvidence = thinEvidence && all.length < minSources;

  // Non-product Queries never produce Products or Offers, whatever the model returned.
  if (!productsEnabled) analysis.recommendations = [];

  const verification = await verifyReport(analysis, all, { spend, maxSpend, failures, emit });

  const products = productsEnabled
    ? await productService.resolveProductsWithOffers(analysis.recommendations, query, {
        ...hooks,
        // The report being written is the evidence for each Product's Deal Score sentiment
        evidence: { confidence: analysis.confidence, pros: analysis.pros, cons: analysis.cons },
      })
    : [];
  emit({ type: "products", count: products.length });

  const agent = {
    steps: step,
    maxSteps,
    maxSpendUSD: maxSpend,
    spendUSD: spend.cost,
    stopReason: stop ? stop.reason : STOP_REASONS.COMPLETED,
    stoppedEarly: Boolean(stop),
    note: [stop && stop.note, matchingSkipped && "Offer matching was skipped because a spend limit was reached; some Offers may be missing."].filter(Boolean).join(" ") || null,
    budgetPeriod: stop && stop.period ? stop.period : null,
    thinEvidence,
    // Offers of some Products were not matched with the AI because a spend limit was reached
    matchingSkipped,
    failures,
    verification,
  };
  emit({ type: "completed", steps: step, spendUSD: spend.cost, stopReason: agent.stopReason });

  return {
    query,
    analysis,
    sources: {
      youtube: all.filter((s) => s.source_type === "youtube"),
      reddit: all.filter((s) => s.source_type === "reddit"),
      all,
    },
    products,
    metadata: { agent, model: spend.models[0] || config.agentModel, tokens_input: spend.tokensInput, tokens_output: spend.tokensOutput, ai_cost: spend.cost },
  };
}

const squash = (text) => String(text || "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Deterministic fallback when the model cannot check the report (spend cap, outage): a pro or con
 * ships only if it cites a gathered source URL, a quote only if its text appears verbatim in a
 * gathered source. Everything else is removed (in place).
 * @returns {number} how many claims were removed
 */
function keepOnlyEvidenced(analysis, sources) {
  const urls = new Set(sources.map((s) => s.url));
  const corpus = sources.map((s) => squash(`${s.title} ${s.text}`));
  const cited = (c) => (c.sources || []).some((u) => urls.has(u));
  const verbatim = (q) => {
    const text = squash(q.text);
    return text.length > 0 && corpus.some((doc) => doc.includes(text));
  };
  const before = analysis.pros.length + analysis.cons.length + analysis.quotes.length;
  analysis.pros = analysis.pros.filter(cited);
  analysis.cons = analysis.cons.filter(cited);
  analysis.quotes = analysis.quotes.filter(verbatim);
  return before - (analysis.pros.length + analysis.cons.length + analysis.quotes.length);
}

/**
 * Check each pro, con and quote against the gathered evidence; unsupported claims are removed
 * from the report (in place). When the model check does not happen (per-search cap reached,
 * daily/monthly budget used up, or an outage) the report is marked `unverified` and only claims
 * the deterministic check can tie to the gathered evidence ship (see keepOnlyEvidenced).
 */
async function verifyReport(analysis, sources, { spend, maxSpend, failures, emit }) {
  const claims = [
    ...analysis.pros.map((c, i) => ({ id: `pro:${i}`, text: c.point })),
    ...analysis.cons.map((c, i) => ({ id: `con:${i}`, text: c.point })),
    ...analysis.quotes.map((q, i) => ({ id: `quote:${i}`, text: `"${q.text}" (${q.url})` })),
  ];
  let result;
  if (claims.length === 0) {
    result = { status: "checked", checked: 0, dropped: 0 };
  } else {
    let skipReason = null;
    if (spend.cost >= maxSpend) skipReason = "spend_cap";
    else if (!(await costMonitorService.authorizeRequest(spend.cost)).authorized) skipReason = "budget_exhausted";

    if (skipReason) {
      result = { status: "skipped", reason: skipReason, unverified: true, checked: 0, dropped: keepOnlyEvidenced(analysis, sources) };
    } else {
      try {
        // Usage is recorded by the hook even when the reply turns out unusable
        const verdicts = await openaiProvider.verifyClaims(claims, sources, { onUsage: (usage) => spend.add(usage) });
        const unsupported = new Set(verdicts.filter((v) => !v.supported).map((v) => v.id));
        const keep = (kind) => (_, i) => !unsupported.has(`${kind}:${i}`);
        analysis.pros = analysis.pros.filter(keep("pro"));
        analysis.cons = analysis.cons.filter(keep("con"));
        analysis.quotes = analysis.quotes.filter(keep("quote"));
        result = { status: "checked", checked: claims.length, dropped: unsupported.size };
      } catch (error) {
        failures.push({ tool: "verify_claims", error: error.message });
        result = { status: "failed", unverified: true, checked: 0, dropped: keepOnlyEvidenced(analysis, sources) };
      }
    }
  }
  emit({ type: "verification", status: result.status, checked: result.checked, dropped: result.dropped });
  return result;
}

module.exports = { runSearchAgent };
