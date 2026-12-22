const { z } = require("zod");

/**
 * Zod Schemas for AI Analysis
 * Used for OpenAI structured outputs and validation
 */

// Pro item schema
const proSchema = z.object({
  point: z.string().describe("A positive aspect or benefit"),
  sources: z
    .array(z.string())
    .describe("URLs or references supporting this pro"),
});

// Con item schema
const conSchema = z.object({
  point: z.string().describe("A negative aspect or drawback"),
  sources: z
    .array(z.string())
    .describe("URLs or references supporting this con"),
});

// Warning schema
const warningSchema = z.object({
  warning: z.string().describe("A caution or important consideration"),
  severity: z
    .enum(["high", "medium", "low"])
    .describe("Severity level of the warning"),
});

// Quote schema
const quoteSchema = z.object({
  text: z.string().describe("The exact quote or key statement"),
  author: z.string().describe("Author or source of the quote"),
  source: z.string().describe("Source name (channel, subreddit, username)"),
  url: z.string().describe("URL to the original source"),
});

// Summary schema
const summarySchema = z.object({
  title: z
    .string()
    .describe('Brief title for the analysis (e.g., "LG C4 — Quick Answer")'),
  verdict: z.string().describe("1-2 sentence recommendation or conclusion"),
});

// A Product the report picks (for AI generation; the model's output key stays "recommendations")
// Note: Products and Offers are resolved after analysis, not by AI
const productPickSchema = z.object({
  name: z
    .string()
    .describe(
      'Specific product name or model number (e.g., "Sony WH-1000XM5", not "wireless headphones")',
    ),
  summary: z
    .string()
    .describe("Brief reason why this product is recommended (1 sentence)"),
  score: z
    .number()
    .min(0)
    .max(100)
    .describe("Recommendation score from 0-100 based on analysis"),
  brand: z
    .string()
    .nullable()
    .describe('Manufacturer of the product (e.g., "LG", "Apple"), or null if unknown'),
  // The AI output contract: keep in step with the Category migrations and TYPE_KEYWORDS (classification.service.js)
  category: z
    .enum(["tvs", "tech", "video-games"])
    .nullable()
    .describe("tvs for televisions; tech for laptops and smartphones; video-games for consoles, handhelds and gaming accessories; null for anything else"),
  productType: z
    .enum(["tvs", "laptops", "smartphones", "consoles", "handhelds", "accessories"])
    .nullable()
    .describe("Product type within the category, or null if it is none of these"),
});

// Complete AI analysis response schema
const aiAnalysisSchema = z.object({
  summary: summarySchema,
  pros: z.array(proSchema).describe("Array of positive aspects"),
  cons: z.array(conSchema).describe("Array of negative aspects"),
  warnings: z
    .array(warningSchema)
    .describe("Array of warnings or important considerations"),
  recommendations: z
    .array(productPickSchema)
    .describe(
      "Array of specific product recommendations (empty if query is not product-related)",
    ),
  quotes: z.array(quoteSchema).describe("Array of notable quotes from sources"),
  confidence: z
    .enum(["high", "medium", "low"])
    .describe("Confidence level based on source quality and consensus"),
});

// Product matching: the agent's verdict on each candidate Offer
const offerMatchSchema = z.object({
  matches: z.array(
    z.object({
      index: z.number().int().describe("Index of the Offer in the candidate list"),
      confidence: z
        .number()
        .min(0)
        .max(1)
        .describe("Confidence from 0 to 1 that the Offer is exactly the same Product"),
    }),
  ),
});

// Verification: the agent's verdict on each claim of a draft report
const claimVerdictSchema = z.object({
  verdicts: z.array(
    z.object({
      id: z.string().describe("The claim id as given"),
      supported: z.boolean().describe("True only if the evidence supports the claim"),
    }),
  ),
});

// Type exports for TypeScript-like usage in JSDoc
/**
 * @typedef {z.infer<typeof proSchema>} Pro
 * @typedef {z.infer<typeof conSchema>} Con
 * @typedef {z.infer<typeof warningSchema>} Warning
 * @typedef {z.infer<typeof quoteSchema>} Quote
 * @typedef {z.infer<typeof summarySchema>} Summary
 * @typedef {z.infer<typeof productPickSchema>} ProductPick
 * @typedef {z.infer<typeof aiAnalysisSchema>} AIAnalysis
 */

module.exports = {
  proSchema,
  conSchema,
  warningSchema,
  quoteSchema,
  summarySchema,
  productPickSchema,
  aiAnalysisSchema,
  offerMatchSchema,
  claimVerdictSchema,
};
