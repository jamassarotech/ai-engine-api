const OpenAI = require("openai");
const { z } = require("zod");
const { zodResponseFormat } = require("openai/helpers/zod");
const config = require("../config");
const logger = require("../utils/logger");
const { AIError } = require("../utils/errors");
const { aiAnalysisSchema, offerMatchSchema, claimVerdictSchema } = require("../utils/schemas");

/**
 * OpenAI Provider
 * Integrates with OpenAI API for structured analysis generation
 */

let openai = null;

/**
 * Initialize OpenAI client
 * @returns {OpenAI} OpenAI client instance
 */
function getClient() {
  if (!openai) {
    if (!config.openaiApiKey) {
      throw new AIError("OpenAI API key not configured");
    }
    openai = new OpenAI({ apiKey: config.openaiApiKey });
  }
  return openai;
}

/**
 * Calculate estimated cost for OpenAI API call
 * @param {string} model - Model name
 * @param {number} inputTokens - Input tokens
 * @param {number} outputTokens - Output tokens
 * @returns {number} Cost in USD
 */
function calculateCost(model, inputTokens, outputTokens) {
  // Pricing as of 2026 (approximate)
  const pricing = {
    "gpt-4o": { input: 2.5 / 1_000_000, output: 10 / 1_000_000 },
    "gpt-4o-mini": { input: 0.15 / 1_000_000, output: 0.6 / 1_000_000 },
    "gpt-4-turbo": { input: 10 / 1_000_000, output: 30 / 1_000_000 },
    "gpt-4": { input: 30 / 1_000_000, output: 60 / 1_000_000 },
  };

  const rates = pricing[model] || pricing["gpt-4o"];
  const cost = inputTokens * rates.input + outputTokens * rates.output;

  return parseFloat(cost.toFixed(6));
}

/**
 * Handle OpenAI API errors
 * @param {Error} error - Error object
 * @param {string} context - Context (query)
 * @throws {AIError}
 */
function handleOpenAIError(error, context) {
  if (error.status) {
    const { status, message } = error;

    // Rate limit
    if (status === 429) {
      logger.error("OpenAI rate limit exceeded", { context });
      throw new AIError(
        "OpenAI rate limit exceeded. Please try again later.",
        error,
      );
    }

    // Authentication
    if (status === 401) {
      logger.error("OpenAI authentication failed", { context });
      throw new AIError("OpenAI API authentication failed", error);
    }

    // Service error
    if (status >= 500) {
      logger.error("OpenAI service error", { status, message, context });
      throw new AIError("OpenAI service temporarily unavailable", error);
    }

    // Other errors
    logger.error("OpenAI API error", { status, message, context });
    throw new AIError(`OpenAI API error: ${message}`, error);
  }

  // Network or other errors
  if (error.code === "ECONNABORTED") {
    logger.error("OpenAI request timeout", { context });
    throw new AIError("OpenAI request timeout", error);
  }

  // Parsing error
  if (error instanceof SyntaxError) {
    logger.error("Failed to parse OpenAI response", {
      error: error.message,
      context,
    });
    throw new AIError("Failed to parse AI response", error);
  }

  // Zod validation error
  if (error.name === "ZodError") {
    logger.error("AI response validation failed", {
      error: error.message,
      issues: error.issues,
      context,
    });
    throw new AIError("AI response does not match expected format", error);
  }

  // Unknown error
  logger.error("OpenAI provider error", {
    error: error.message,
    errorName: error.name,
    errorStack: error.stack,
    context,
  });
  throw new AIError("AI analysis failed", error);
}

/**
 * One structured-output chat completion, parsed with `schema`. Usage is reported to `onUsage` as
 * soon as the API returns it, so spend is recorded even when the reply then fails to parse.
 * @param {Object} params
 * @param {string} params.model
 * @param {string} params.system - System prompt
 * @param {string} params.user - User prompt
 * @param {Object} params.schema - zod schema of the reply
 * @param {string} params.name - Response format name
 * @param {string} params.context - Names the call in error logs
 * @param {Function} [params.onUsage]
 */
async function structuredCall({ model, system, user, schema, name, context, onUsage }) {
  try {
    const completion = await getClient().chat.completions.create({
      model,
      temperature: 0,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: zodResponseFormat(schema, name),
    });
    if (onUsage && completion.usage) onUsage(usageOf(model, completion.usage));
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new AIError("No response from OpenAI");
    return schema.parse(JSON.parse(content));
  } catch (error) {
    return handleOpenAIError(error, context);
  }
}

/**
 * Ask the agent whether vendor Offers without a model number or GTIN are the same Product.
 * @param {{name: string, modelNumber?: string}} product
 * @param {Array<{title: string, vendor: string, price: number}>} offers
 * @param {{model?: string, onUsage?: Function}} [options]
 * @returns {Promise<Array<{index: number, confidence: number}>>}
 */
async function matchOffers(product, offers, options = {}) {
  const list = offers
    .map((o, i) => `[${i}] ${o.vendor} | ${o.title} | ${o.price} ${o.currency || ""}`)
    .join("\n");
  const { matches } = await structuredCall({
    model: options.model || "gpt-4o-mini",
    system:
      "You match retailer offers to a specific consumer product. An offer is the same Product only if it is the same model and variant (same size, same year). Bundles, accessories and other generations are different. Give a confidence from 0 to 1 for every offer; be conservative.",
    user: `Product: ${product.name}${product.modelNumber ? ` (model ${product.modelNumber})` : ""}\n\nOffers:\n${list}`,
    schema: offerMatchSchema,
    name: "offer_matches",
    context: product.name,
    onUsage: options.onUsage,
  });
  return matches;
}

/** Token and cost figures of one completion, in the shape the spend tracker records. */
function usageOf(model, usage) {
  return {
    model,
    tokens_input: usage.prompt_tokens,
    tokens_output: usage.completion_tokens,
    ai_cost: calculateCost(model, usage.prompt_tokens, usage.completion_tokens),
  };
}

const AGENT_SYSTEM_PROMPT = `You are Deal Advisor's research agent. You answer a shopper's Query with a buying research report built ONLY from evidence you gathered with your tools.

Work like this:
- Use search_youtube and search_reddit to gather evidence. If results are thin or one-sided, search again with different terms.
- For product, comparison and "best of" Queries, name the specific Products (exact model names), then call lookup_offers for each Product you will recommend. A comparison must cover every Product compared.
- For Queries that are not about buying a Product (troubleshooting, how-to, general questions) do NOT recommend Products and do not call the Product tools.
- If a tool returns an error, carry on with what you have and say so in a warning.
- Every pro, con and quote must be supported by a gathered source; cite the source URL.
- When you have enough evidence, reply with the final report as JSON matching the response schema (no tool call).`;

/**
 * One step of the agent loop: a single chat completion that may request tool calls.
 * @param {Object} params
 * @param {Array} params.messages - Chat history (system prompt is added here)
 * @param {Array} params.tools - OpenAI function-tool definitions
 * @param {boolean} [params.forceFinal] - Forbid tool calls: the model must write the final report
 * @returns {Promise<{message: Object, usage: Object}>} The raw assistant message
 *   ({content, tool_calls}) and {model, tokens_input, tokens_output, ai_cost}
 */
async function agentStep({ messages, tools, forceFinal = false }) {
  const model = config.agentModel || "gpt-4o";
  try {
    const request = {
      model,
      temperature: 0.2,
      messages: [{ role: "system", content: AGENT_SYSTEM_PROMPT }, ...messages],
      response_format: zodResponseFormat(aiAnalysisSchema, "buying_analysis"),
    };
    if (tools && tools.length > 0) {
      request.tools = tools;
      request.tool_choice = forceFinal ? "none" : "auto";
    }
    const completion = await getClient().chat.completions.create(request);
    const message = completion.choices[0]?.message;
    if (!message) throw new AIError("No response from OpenAI");
    return { message, usage: usageOf(model, completion.usage) };
  } catch (error) {
    return handleOpenAIError(error, "agent step");
  }
}

/**
 * Check each claim of a draft report against the evidence the agent gathered.
 * @param {Array<{id: string, text: string}>} claims
 * @param {Array<{url: string, title: string, text: string}>} evidence
 * @param {{onUsage?: Function}} [options] - receives the usage even when the reply is unusable
 * @returns {Promise<Array<{id: string, supported: boolean}>>}
 */
async function verifyClaims(claims, evidence, options = {}) {
  const max = config.sourceContentMaxLength || 800;
  const evidenceText = evidence
    .map((s, i) => `[${i + 1}] ${s.url}\n${s.title}\n${(s.text || "").slice(0, max)}`)
    .join("\n---\n");
  const claimsText = claims.map((c) => `${c.id}: ${c.text}`).join("\n");
  const { verdicts } = await structuredCall({
    model: config.agentModel || "gpt-4o",
    system:
      "You fact-check claims against evidence. A claim is supported only if the evidence states it or clearly implies it. Quotes must appear in the evidence. Answer for every claim id.",
    user: `Evidence:\n${evidenceText}\n\nClaims:\n${claimsText}`,
    schema: claimVerdictSchema,
    name: "claim_verdicts",
    context: "claim verification",
    onUsage: options.onUsage,
  });
  return verdicts;
}

const radarDraftSchema = z.object({
  summary: z.string().describe("Two or three sentences restating the source item; no claim that is not in it"),
  quote: z.string().nullable().describe("One sentence copied exactly from the source item, or null"),
  sourceUrl: z.string().describe("The URL of the source item the summary is based on"),
  brand: z.string().nullable().describe("The slug of the one listed Brand the item is about, or null"),
});
const radarVerdictSchema = z.object({
  addsClaims: z.boolean().describe("True if the summary states anything the source item does not support"),
  unsupported: z.array(z.string()).describe("The unsupported claims"),
});

/**
 * Radar: write a summary (and an optional verbatim quote) for one feed item.
 * The caller enforces the ADR 0002 guardrails on the result; this never publishes anything.
 * @param {{title: string, url: string, text: string}} item
 * @param {{name: string}} source - the Radar Source that served the item
 * @param {{model?: string, brands?: Array, onUsage?: Function}} [options]
 * @returns {Promise<{summary: string, quote: string|null, sourceUrl: string, brand: string|null}>}
 */
async function writeRadarEntry(item, source, options = {}) {
  const { model = "gpt-4o-mini", brands = [], onUsage } = options;
  const brandLine = brands.length
    ? ` If the item is about exactly one of these Brands, give its slug in "brand", otherwise null: ${brands.map((b) => `${b.slug} (${b.name})`).join(", ")}.`
    : ' Set "brand" to null.';
  return structuredCall({
    model,
    system:
      "You write entries for a tech radar. Restate the source item in two or three neutral sentences. Add no claim, number, date or opinion that is not in the source item. If you quote, copy one sentence exactly, character for character, or give null. Cite the item's own URL." + brandLine,
    user: `Source: ${source.name}\nURL: ${item.url}\nTitle: ${item.title}\n\n${item.text}`,
    schema: radarDraftSchema,
    name: "radar_entry",
    context: item.title,
    onUsage,
  });
}

/**
 * Radar verification step: does the summary add any claim the source item does not support?
 * @returns {Promise<{addsClaims: boolean, unsupported: string[]}>}
 */
async function verifyRadarSummary(summary, item, options = {}) {
  return structuredCall({
    model: options.model || "gpt-4o-mini",
    system:
      "You fact-check a summary against its source item. Flag the summary if it states anything (fact, figure, date, name, causal claim) that the source item does not support.",
    user: `Source item:\n${item.title}\n${item.text}\n\nSummary:\n${summary}`,
    schema: radarVerdictSchema,
    name: "radar_verdict",
    context: item.title,
    onUsage: options.onUsage,
  });
}

const radarDuplicateSchema = z.object({
  sameStory: z.boolean().describe("True only if both items report the same event or announcement"),
});

/**
 * Radar merge confirmation: do a new feed item and an existing entry cover the same story?
 * The caller only asks when the deterministic title detector already found a likely match.
 * @returns {Promise<{sameStory: boolean}>}
 */
async function confirmRadarDuplicate(item, entry, options = {}) {
  return structuredCall({
    model: options.model || "gpt-4o-mini",
    system:
      "You decide whether two news items from different sources report the same story (the same event or announcement). Different stories about the same product or brand are not the same story.",
    user: `Item A (new):\n${item.title}\n${item.text}\n\nItem B (published):\n${entry.title}\n${entry.summary}`,
    schema: radarDuplicateSchema,
    name: "radar_duplicate",
    context: item.title,
    onUsage: options.onUsage,
  });
}

module.exports = {
  confirmRadarDuplicate,
  writeRadarEntry,
  verifyRadarSummary,
  agentStep,
  verifyClaims,
  matchOffers,
};
