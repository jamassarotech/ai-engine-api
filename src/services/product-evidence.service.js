const productRepository = require("../repositories/product.repository");
const evidenceRepository = require("../repositories/product-evidence.repository");
const { NotFoundError } = require("../utils/errors");
const { isWebUrl } = require("../utils/url");

/**
 * Product Evidence Service
 * What reviewers and the community say about a Product, taken from the evidence the Research
 * Reports already stored (no AI or outside calls). Every claim carries its source.
 */

const MAX_VIDEOS = 3;
// Whitespace is normalised; capitalisation must match
const squash = (text) => String(text || "").replace(/\s+/g, " ").trim();
const isUrl = isWebUrl;

/** A quote is shown only if its text appears word for word in a source gathered for the report. */
function verbatimQuotes(quotes, sources) {
  const corpus = sources.map((s) => squash(`${s.title} ${s.text}`));
  return (quotes || [])
    .filter((q) => {
      const text = squash(q.text);
      return text.length > 0 && isUrl(q.url) && corpus.some((doc) => doc.includes(text));
    })
    .map((q) => ({ text: q.text, author: q.author, source: q.source, url: q.url }));
}

const withSources = (claims) =>
  (claims || []).map((c) => ({ point: c.point, sources: (c.sources || []).filter(isUrl) }));

const emptyEvidence = (product) => ({
  slug: product.slug,
  name: product.name,
  researched: false,
  verified: false,
  researchQuery: product.name,
  // Why pros, cons and warnings are left out of a researched Product: "multiple_products" (the report
  // compares several Products, so its claims are not about this one) or "unverified"; null when shown
  hiddenClaims: null,
  report: null,
  videos: [],
  quotes: [],
  pros: [],
  cons: [],
  warnings: [],
});

/**
 * @param {string} slug - Product slug
 * @throws {NotFoundError} for an unknown Product
 */
async function getProductEvidence(slug) {
  const product = await productRepository.findBySlug(slug);
  if (!product) throw new NotFoundError("Product not found");

  const report = await evidenceRepository.findBestReport(product.name);
  if (!report) return emptyEvidence(product);

  const sources = await evidenceRepository.findSources(report.query_id);
  // Claims are report-wide and unverified claims are never shown, so they are shown only when they
  // can fairly be read as about this Product
  const hiddenClaims =
    report.recommendation_count !== 1 ? "multiple_products" : report.verified ? null : "unverified";
  const showClaims = hiddenClaims === null;
  return {
    ...emptyEvidence(product),
    researched: true,
    hiddenClaims,
    verified: report.verified,
    report: {
      slug: report.query_slug,
      query: report.original_query,
      confidence: report.confidence,
      generatedAt: new Date(report.generated_at).toISOString(),
    },
    videos: sources
      .filter((s) => s.source_type === "youtube" && isUrl(s.url))
      .slice(0, MAX_VIDEOS)
      .map((s) => ({
        title: s.title,
        channel: s.author,
        url: s.url,
        views: s.score === null ? null : Number(s.score),
        publishedAt: s.published_at ? new Date(s.published_at).toISOString() : null,
      })),
    quotes: verbatimQuotes(report.quotes_json, sources),
    pros: showClaims ? withSources(report.pros_json) : [],
    cons: showClaims ? withSources(report.cons_json) : [],
    warnings: showClaims ? (report.warnings_json || []).map((w) => ({ warning: w.warning, severity: w.severity })) : [],
  };
}

module.exports = { getProductEvidence };
