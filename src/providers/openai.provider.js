const OpenAI = require("openai");
const { z } = require("zod");
const { zodResponseFormat } = require("openai/helpers/zod");
const config = require("../config");
const logger = require("../utils/logger");
const { AIError } = require("../utils/errors");
const { aiAnalysisSchema, listingMatchSchema, claimVerdictSchema } = require("../utils/schemas");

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
 * Generate structured buying analysis from sources
 * @param {string} query - Original search query
 * @param {Array} sources - Array of normalized sources (YouTube, Reddit)
 * @param {Object} options - Generation options
 * @param {string} options.model - Model to use (default: gpt-4o)
 * @param {number} options.temperature - Temperature (default: 0.3)
 * @returns {Promise<Object>} Analysis result with metadata
 */
async function generateAnalysis(query, sources, options = {}) {
  const { model = "gpt-4o", temperature = 0.3 } = options;

  if (!sources || sources.length === 0) {
    throw new AIError("No sources provided for analysis");
  }

  try {
    logger.info("Generating AI analysis", {
      query,
      sourceCount: sources.length,
      model,
    });

    const startTime = Date.now();

    // Prepare sources for AI prompt
    const sourcesText = formatSourcesForPrompt(sources);

    // Build system and user prompts
    const systemPrompt = buildSystemPrompt();
    const userPrompt = buildUserPrompt(query, sourcesText);

    // Call OpenAI with structured output
    const client = getClient();
    const completion = await client.chat.completions.create({
      model,
      temperature,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: zodResponseFormat(aiAnalysisSchema, "buying_analysis"),
    });

    const latencyMs = Date.now() - startTime;

    // Extract result
    const message = completion.choices[0]?.message;
    if (!message?.content) {
      throw new AIError("No response from OpenAI");
    }

    // Parse JSON response
    const analysis = JSON.parse(message.content);

    // Validate with Zod
    const validatedAnalysis = aiAnalysisSchema.parse(analysis);

    // Calculate cost (approximate)
    const usage = completion.usage;
    const cost = calculateCost(
      model,
      usage.prompt_tokens,
      usage.completion_tokens,
    );

    logger.info("AI analysis completed", {
      query,
      latencyMs,
      tokensInput: usage.prompt_tokens,
      tokensOutput: usage.completion_tokens,
      cost,
    });

    return {
      analysis: validatedAnalysis,
      metadata: {
        model,
        tokens_input: usage.prompt_tokens,
        tokens_output: usage.completion_tokens,
        ai_cost: cost,
        latency_ms: latencyMs,
      },
    };
  } catch (error) {
    return handleOpenAIError(error, query);
  }
}

/**
 * Format sources for AI prompt
 * @param {Array} sources - Normalized sources
 * @returns {string} Formatted sources text
 */
function formatSourcesForPrompt(sources) {
  const maxContentLength = config.sourceContentMaxLength || 800;

  return sources
    .map((source, index) => {
      const type = source.source_type.toUpperCase();
      const date = source.published_at
        ? new Date(source.published_at).toLocaleDateString()
        : "Unknown date";

      return `
[${index + 1}] ${type} | ${source.title}
Author: ${source.author || "Unknown"}
Published: ${date}
Score: ${source.score?.toLocaleString() || 0} ${source.source_type === "youtube" ? "views" : "upvotes"}
URL: ${source.url}
Content: ${source.text ? source.text.substring(0, maxContentLength) : "No content available"}
${source.text && source.text.length > maxContentLength ? "..." : ""}
---`;
    })
    .join("\n");
}

/**
 * Build system prompt for AI
 * @returns {string} System prompt
 */
function buildSystemPrompt() {
  return `You are an expert buying research analyst. Your role is to analyze user-generated content from YouTube and Reddit to provide objective, data-driven buying advice.

Your analysis should:
- Be balanced and objective
- Highlight both positive and negative aspects
- Include important warnings or caveats
- Extract notable quotes that support key points
- Provide specific product recommendations when applicable
- Provide a clear, actionable verdict
- Base confidence on source quality, recency, and consensus

Guidelines:
- Focus on practical buying decision factors
- Prioritize recent information
- Note contradictions or disagreements in sources
- Flag potential biases (sponsored content, fanboy posts, etc.)
- Consider different use cases and buyer profiles
- Be concise but thorough

Response format:
- Summary: Brief title + 1-2 sentence verdict
- Pros: List positive aspects with source references
- Cons: List negative aspects with source references
- Warnings: Flag important caveats (price, compatibility, alternatives)
- Recommendations: List 3-5 specific products with EXACT model names/numbers (e.g., "Sony WH-1000XM5", not "Sony headphones"). Only include if query is product-related. Use empty array [] for non-product queries like "how to fix" or troubleshooting questions.
- Quotes: Extract 3-5 impactful quotes from sources
- Confidence: High (strong consensus), Medium (mixed), Low (limited/conflicting data)

IMPORTANT for Recommendations:
- Always use SPECIFIC model names and numbers (e.g., "Sony WH-1000XM5", "LG C4 OLED 65-inch", "Apple AirPods Pro 2nd Gen")
- Do NOT use generic names like "Sony headphones" or "budget option"
- For each product give its brand (manufacturer), category (tvs or tech) and productType (tvs, laptops or smartphones); use null when it is none of these or unknown
- Include 3-5 products ranked by score (0-100)
- Base scores on source consensus, reviews, and analysis
- Return empty array [] if query is not about buying/comparing products`;
}

/**
 * Build user prompt for specific query
 * @param {string} query - Search query
 * @param {string} sourcesText - Formatted sources
 * @returns {string} User prompt
 */
function buildUserPrompt(query, sourcesText) {
  return `Query: "${query}"

Analyze the following sources and provide a structured buying analysis:

${sourcesText}

Based on these sources, generate a comprehensive buying analysis for: "${query}"`;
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
 * Test a simple completion
 * @param {string} prompt - Test prompt
 * @returns {Promise<Object>} Test result
 */
async function testCompletion(prompt = "Say hello") {
  try {
    const client = getClient();
    const completion = await client.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 50,
    });

    logger.info("OpenAI test completion successful");
    return {
      success: true,
      response: completion.choices[0]?.message?.content,
    };
  } catch (error) {
    logger.error("OpenAI test failed", { error: error.message });
    return {
      success: false,
      error: error.message,
    };
  }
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
 * Ask the agent whether vendor listings without a model number or GTIN are the same Product.
 * @param {{name: string, modelNumber?: string}} product
 * @param {Array<{title: string, vendor: string, price: number}>} listings
 * @returns {Promise<Array<{index: number, confidence: number}>>}
 */
async function matchListings(product, listings, options = {}) {
  const { model = "gpt-4o-mini" } = options;
  try {
    const list = listings
      .map((l, i) => `[${i}] ${l.vendor} | ${l.title} | ${l.price} ${l.currency || ""}`)
      .join("\n");
    const completion = await getClient().chat.completions.create({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "You match retailer listings to a specific consumer product. A listing is the same Product only if it is the same model and variant (same size, same year). Bundles, accessories and other generations are different. Give a confidence from 0 to 1 for every listing; be conservative.",
        },
        {
          role: "user",
          content: `Product: ${product.name}${product.modelNumber ? ` (model ${product.modelNumber})` : ""}\n\nListings:\n${list}`,
        },
      ],
      response_format: zodResponseFormat(listingMatchSchema, "listing_matches"),
    });
    if (options.onUsage && completion.usage) {
      options.onUsage(usageOf(model, completion.usage));
    }
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new AIError("No response from OpenAI");
    return listingMatchSchema.parse(JSON.parse(content)).matches;
  } catch (error) {
    return handleOpenAIError(error, product.name);
  }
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
 * @returns {Promise<{verdicts: Array<{id: string, supported: boolean}>, usage: Object}>}
 */
async function verifyClaims(claims, evidence) {
  const model = config.agentModel || "gpt-4o";
  try {
    const max = config.sourceContentMaxLength || 800;
    const evidenceText = evidence
      .map((s, i) => `[${i + 1}] ${s.url}\n${s.title}\n${(s.text || "").slice(0, max)}`)
      .join("\n---\n");
    const claimsText = claims.map((c) => `${c.id}: ${c.text}`).join("\n");
    const completion = await getClient().chat.completions.create({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "You fact-check claims against evidence. A claim is supported only if the evidence states it or clearly implies it. Quotes must appear in the evidence. Answer for every claim id.",
        },
        { role: "user", content: `Evidence:\n${evidenceText}\n\nClaims:\n${claimsText}` },
      ],
      response_format: zodResponseFormat(claimVerdictSchema, "claim_verdicts"),
    });
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new AIError("No response from OpenAI");
    return {
      verdicts: claimVerdictSchema.parse(JSON.parse(content)).verdicts,
      usage: usageOf(model, completion.usage),
    };
  } catch (error) {
    return handleOpenAIError(error, "claim verification");
  }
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
 * @param {{name: string}} portal
 * @returns {Promise<{summary: string, quote: string|null, sourceUrl: string}>}
 */
async function writeRadarEntry(item, portal, options = {}) {
  const { model = "gpt-4o-mini", brands = [] } = options;
  const brandLine = brands.length
    ? ` If the item is about exactly one of these Brands, give its slug in "brand", otherwise null: ${brands.map((b) => `${b.slug} (${b.name})`).join(", ")}.`
    : ' Set "brand" to null.';
  try {
    const completion = await getClient().chat.completions.create({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "You write entries for a tech radar. Restate the source item in two or three neutral sentences. Add no claim, number, date or opinion that is not in the source item. If you quote, copy one sentence exactly, character for character, or give null. Cite the item's own URL." + brandLine,
        },
        { role: "user", content: `Portal: ${portal.name}\nURL: ${item.url}\nTitle: ${item.title}\n\n${item.text}` },
      ],
      response_format: zodResponseFormat(radarDraftSchema, "radar_entry"),
    });
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new AIError("No response from OpenAI");
    return radarDraftSchema.parse(JSON.parse(content));
  } catch (error) {
    return handleOpenAIError(error, item.title);
  }
}

/**
 * Radar verification step: does the summary add any claim the source item does not support?
 * @returns {Promise<{addsClaims: boolean, unsupported: string[]}>}
 */
async function verifyRadarSummary(summary, item, options = {}) {
  const { model = "gpt-4o-mini" } = options;
  try {
    const completion = await getClient().chat.completions.create({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "You fact-check a summary against its source item. Flag the summary if it states anything (fact, figure, date, name, causal claim) that the source item does not support.",
        },
        { role: "user", content: `Source item:\n${item.title}\n${item.text}\n\nSummary:\n${summary}` },
      ],
      response_format: zodResponseFormat(radarVerdictSchema, "radar_verdict"),
    });
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new AIError("No response from OpenAI");
    return radarVerdictSchema.parse(JSON.parse(content));
  } catch (error) {
    return handleOpenAIError(error, item.title);
  }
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
  const { model = "gpt-4o-mini" } = options;
  try {
    const completion = await getClient().chat.completions.create({
      model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "You decide whether two news items from different portals report the same story (the same event or announcement). Different stories about the same product or brand are not the same story.",
        },
        {
          role: "user",
          content: `Item A (new):\n${item.title}\n${item.text}\n\nItem B (published):\n${entry.title}\n${entry.summary}`,
        },
      ],
      response_format: zodResponseFormat(radarDuplicateSchema, "radar_duplicate"),
    });
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new AIError("No response from OpenAI");
    return radarDuplicateSchema.parse(JSON.parse(content));
  } catch (error) {
    return handleOpenAIError(error, item.title);
  }
}

module.exports = {
  confirmRadarDuplicate,
  writeRadarEntry,
  verifyRadarSummary,
  agentStep,
  verifyClaims,
  generateAnalysis,
  matchListings,
  testCompletion,
};
