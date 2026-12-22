const fs = require("fs");
const config = require("../config");
const logger = require("../utils/logger");
const clock = require("../utils/clock");
const feedProvider = require("../providers/feed.provider");
const openaiProvider = require("../providers/openai.provider");
const radarRepository = require("../repositories/radar.repository");
const crypto = require("crypto");
const costMonitorService = require("./cost-monitor.service");
const jobRunService = require("./job-run.service");
const { createSpendTracker } = require("../utils/spend-tracker");
const { JOBS } = require("../utils/constants");
const { safeErrorText, errorClassOf } = require("../utils/safe-error");
const { ValidationError, NotFoundError } = require("../utils/errors");

/**
 * Radar Service (ADR 0002). Entries publish automatically; the guardrails are enforced here,
 * in code, AFTER the model call:
 *   1. the cited source URL must be the feed item and sit on the domain of the Source that served it;
 *   2. the verification step must not flag the summary as adding claims;
 *   3. a quote is kept only if it appears verbatim in the source item text.
 */

const hostOf = (url) => {
  try {
    const u = new URL(url);
    return ["http:", "https:"].includes(u.protocol) ? u.hostname.toLowerCase().replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** Approved Sources, read from the config file on every run (adding one needs no code change). */
function loadSources() {
  const parsed = JSON.parse(fs.readFileSync(config.radarPortalsFile, "utf8"));
  return (Array.isArray(parsed) ? parsed : parsed.portals || []).map((p) => ({
    ...p,
    domains: (p.domains && p.domains.length ? p.domains : [hostOf(p.feedUrl)]).map((d) => d.toLowerCase().replace(/^www\./, "")),
  }));
}

/** True when the URL sits on one of the Source's own domains. */
function isOnSource(url, source) {
  const host = hostOf(url);
  if (!host) return false;
  return source.domains.some((d) => host === d || host.endsWith(`.${d}`));
}

const squash = (s) => s.replace(/\s+/g, " ").trim();
const isVerbatim = (quote, source) => {
  const q = squash(quote || "");
  return q.length > 0 && squash(source).includes(q);
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text, phrase) => new RegExp(`(^|[^a-z0-9])${escapeRe(phrase)}([^a-z0-9]|$)`, "i").test(text);

/** Deterministic Brand detection: a known Brand of the Category named in the entry title. */
const detectBrand = (item, brands) => brands.find((b) => mentions(item.title, b.name)) || null;
// Duplicate detector: normalized title tokens (lowercase, no punctuation, no filler words, naive plural stem).
const STOPWORDS = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "its", "is", "are", "new", "tv", "tvs"]);
const titleTokens = (title) =>
  new Set(
    String(title || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((t) => t && !STOPWORDS.has(t))
      .map((t) => (t.length > 3 ? t.replace(/s$/, "") : t)),
  );

/** Jaccard overlap of two titles' tokens, 0..1. */
function titleOverlap(a, b) {
  const x = titleTokens(a);
  const y = titleTokens(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / (x.size + y.size - shared);
}

/**
 * Find an existing entry (same Category, within the time window, from another Source) that the
 * new item very likely repeats: the deterministic title detector proposes, the model confirms.
 */
async function findDuplicate(item, source, categoryId, hooks) {
  const candidates = await radarRepository.findMergeCandidates({
    categoryId,
    publishedAt: item.publishedAt || clock.now().toISOString(),
    windowHours: config.radarMergeWindowHours,
  });
  const ranked = candidates
    .filter((c) => !c.source_names.includes(source.name))
    .map((c) => ({ c, score: titleOverlap(item.title, c.title) }))
    .filter((x) => x.score >= config.radarMergeMinOverlap)
    .sort((a, b) => b.score - a.score);
  for (const { c } of ranked) {
    const verdict = await openaiProvider.confirmRadarDuplicate(item, c, hooks);
    if (verdict && verdict.sameStory === true) return c;
  }
  return null;
}

/**
 * Handle one feed item. @returns {"published"|"merged"|"skipped"|"rejected"}
 */
async function processItem(item, source, ids, hooks) {
  // Guardrail 1 (before spending a model call): the item must be on the domain of the Source that served it.
  if (!isOnSource(item.url, source)) return "rejected";
  if (await radarRepository.sourceUrlExists(item.url)) return "skipped";

  // Same story already published from another Source: cite this one on that entry instead. Only a
  // Source approved for this feed, citing its own domain, can be merged in (checked above), and
  // the merge is recorded as model-confirmed.
  const duplicate = await findDuplicate(item, source, ids.categoryId, hooks);
  if (duplicate) return (await radarRepository.addSource(duplicate.id, source.name, item.url, { modelConfirmed: true })) ? "merged" : "skipped";

  const brands = ids.brandId ? [] : ids.knownBrands;
  const draft = await openaiProvider.writeRadarEntry(item, source, { brands, ...hooks });

  // Guardrail 1 (after): the entry must cite the item we read, on the Source's own domain.
  if (!draft || draft.sourceUrl !== item.url) return "rejected";

  // Guardrail 2: the summary restates the source and adds nothing.
  const summary = squash(draft.summary || "");
  if (!summary) return "rejected";
  const verdict = await openaiProvider.verifyRadarSummary(summary, item, hooks);
  if (!verdict || verdict.addsClaims !== false) return "rejected";

  // Guardrail 3: a quote must be verbatim in the source, otherwise it is dropped (the entry stays).
  const quote = isVerbatim(draft.quote, `${item.title}\n${item.text}`) ? squash(draft.quote) : null;

  // Brand: the Source's own, else named in the title, else the model's proposal. Only Brands known
  // to the Category are accepted, and a proposed one only when the item itself names it.
  let brandId = ids.brandId;
  if (!brandId) {
    const proposed = typeof draft.brand === "string" ? brands.find((b) => b.slug === draft.brand.trim().toLowerCase()) : null;
    const named = proposed && mentions(`${item.title}\n${item.text}`, proposed.name) ? proposed : null;
    brandId = (detectBrand(item, brands) || named || {}).id ?? null;
  }

  const inserted = await radarRepository.insertEntry({
    categoryId: ids.categoryId,
    brandId,
    title: item.title,
    summary,
    quote,
    sourcePortal: source.name,
    sourceUrl: item.url,
    publishedAt: item.publishedAt || clock.now().toISOString(),
  });
  return inserted ? "published" : "skipped";
}

/** The HTTP status behind a failed feed read (the provider wraps the axios error), or null. */
const httpStatusOf = (error) => {
  const status = error?.originalError?.response?.status;
  return Number.isInteger(status) ? status : null;
};

/**
 * Read every approved Source feed and publish new Radar Entries. Idempotent per source URL.
 * The AI spend of the run is written to search_logs as "radar:ingest" and the daily and monthly
 * budgets are checked before every item; when one is used up the run stops (`budgetExhausted`).
 * Every run is recorded in job_runs, with the outcome per Source (`sourceResults`: items fetched, or
 * the failure with its HTTP status), so a Source that stops working is visible.
 * @returns {Promise<{sources: number, failedSources: number, considered: number, published: number, merged: number, skipped: number, rejected: number, failed: number, budgetExhausted: boolean, aiCostUSD: number, status: string}>}
 */
function ingestAll() {
  return jobRunService.recordRun(JOBS.RADAR_INGEST, runIngest);
}

async function runIngest() {
  const sources = loadSources();
  const sourceResults = [];
  const result = { sources: sources.length, sourceResults, failedSources: 0, considered: 0, published: 0, merged: 0, skipped: 0, rejected: 0, failed: 0, budgetExhausted: false };
  const spend = createSpendTracker();
  const hooks = { onUsage: (usage) => spend.add(usage) };
  const startedAt = Date.now();
  let lastError = null;

  try {
    for (const source of sources) {
      if (result.budgetExhausted) {
        sourceResults.push({ source: source.name, status: "skipped", reason: "budget" });
        continue;
      }
      let sourceEntry = null;
      try {
        const categoryId = await radarRepository.findCategoryId(source.category);
        if (!categoryId) throw new Error(`unknown Category "${source.category}"`);
        const brandId = source.brand ? await radarRepository.findBrandId(source.brand) : null;
        const knownBrands = brandId ? [] : await radarRepository.listCategoryBrands(source.category);
        const fetched = await feedProvider.fetchFeed(source.feedUrl, { allowedDomains: source.domains });
        sourceEntry = { source: source.name, status: "ok", fetched: fetched.length };
        sourceResults.push(sourceEntry);
        const items = fetched
          .slice()
          .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
          .slice(0, config.radarMaxItemsPerPortal);

        for (const item of items) {
          if (!(await costMonitorService.authorizeRequest(spend.cost)).authorized) {
            result.budgetExhausted = true;
            break;
          }
          result.considered++;
          try {
            result[await processItem(item, source, { categoryId, brandId, knownBrands }, hooks)]++;
          } catch (error) {
            result.failed++;
            lastError = safeErrorText(error);
            logger.error("Radar item failed", { source: source.name, url: item.url, error: lastError });
          }
        }
      } catch (error) {
        result.failedSources++;
        lastError = safeErrorText(error);
        const failure = { source: source.name, status: "failed", httpStatus: httpStatusOf(error), error: errorClassOf(error) };
        // a Source appears once: a late failure replaces its "ok" entry
        if (sourceEntry) Object.keys(sourceEntry).forEach((k) => delete sourceEntry[k]);
        if (sourceEntry) Object.assign(sourceEntry, failure); else sourceResults.push(failure);
        logger.error("Radar source failed", { source: source.name, httpStatus: failure.httpStatus, error: failure.error });
      }
    }
  } finally {
    await costMonitorService.recordBackgroundSpend("radar:ingest", spend, {
      latencyMs: Date.now() - startedAt,
      errorMessage: lastError,
    });
  }
  result.aiCostUSD = spend.cost;
  const everythingFailed = result.failedSources === result.sources && result.sources > 0;
  const anyProblem = result.failedSources > 0 || result.failed > 0 || result.budgetExhausted;
  result.status = everythingFailed ? "failed" : anyProblem ? "partial" : "ok";
  if (lastError) result.error = lastError;
  return result;
}

// Words that say what a Product is rather than which one: ignored when matching a short model name.
const GENERIC = new Set(["oled", "qled", "led", "tv", "tvs", "4k", "8k", "uhd", "smart", "series", "inch", "the"]);
const modelName = (name) =>
  name.toLowerCase().split(/\s+/).filter((t) => t && !GENERIC.has(t) && !/^\d+("|-?inch)?$/.test(t)).join(" ");

/**
 * Related Products for an entry, deterministically: the Product's name (or its short model name,
 * e.g. "LG C4") appears in the entry title or summary, and Category and Brand do not contradict.
 */
function relatedProductsFor(entry, products) {
  const text = `${entry.title} ${entry.summary}`;
  return products.filter((p) => {
    if (p.category_slug && p.category_slug !== entry.category_slug) return false;
    if (p.brand_slug && entry.brand_slug && p.brand_slug !== entry.brand_slug) return false;
    if (mentions(text, p.name)) return true;
    const short = modelName(p.name);
    return short.length >= 4 && short.includes(" ") && mentions(text, short);
  });
}

/** @param {{category?: string, brand?: string, limit?: number}} filters */
async function listEntries({ category, brand, limit } = {}) {
  const rows = await radarRepository.listLive({ category, brand, limit });
  const products = rows.length ? await radarRepository.listLinkableProducts() : [];
  const reportsByProduct = new Map();
  const reportsFor = async (name) => {
    if (!reportsByProduct.has(name)) reportsByProduct.set(name, await radarRepository.listReportsForProductName(name));
    return reportsByProduct.get(name);
  };
  const related = new Map();
  for (const r of rows) {
    const relatedProducts = relatedProductsFor(r, products);
    const seen = new Set();
    const relatedReports = [];
    for (const p of relatedProducts) {
      for (const rep of await reportsFor(p.name)) {
        if (!seen.has(rep.slug)) { seen.add(rep.slug); relatedReports.push({ slug: rep.slug, title: rep.title }); }
      }
    }
    related.set(r.id, {
      relatedProducts: relatedProducts.map((p) => ({ slug: p.slug, name: p.name })),
      relatedReports,
    });
  }
  return {
    entries: rows.map((r) => ({ ...related.get(r.id), ...presentEntry(r) })),
  };
}

const presentEntry = (r) => ({
  id: r.id,
  category: { slug: r.category_slug, name: r.category_name },
  brand: r.brand_slug ? { slug: r.brand_slug, name: r.brand_name } : null,
  title: r.title,
  summary: r.summary,
  quote: r.quote,
  sourcePortal: r.source_portal,
  sourceUrl: r.source_url,
  sources: r.sources,
  publishedAt: new Date(r.published_at).toISOString(),
  status: r.status,
});

const parseEntryId = (raw) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new ValidationError("Radar Entry id must be a positive integer");
  return n;
};

/** Public: report a problem. Hides the entry until an admin checks it. One report per client per entry. */
async function reportEntry(rawId, reason, clientIp) {
  const id = parseEntryId(rawId);
  const text = typeof reason === "string" ? reason.trim() : "";
  if (!text) throw new ValidationError("reason is required");
  if (text.length > 500) throw new ValidationError("reason must be at most 500 characters");
  const clientHash = crypto.createHash("sha256").update(String(clientIp || "unknown")).digest("hex");
  const outcome = await radarRepository.report(id, clientHash, text);
  if (outcome === "not_found") throw new NotFoundError("Radar Entry not found");
  return { reported: true };
}

/** Admin: entries hidden by reports, with the reasons. */
async function listReported() {
  const rows = await radarRepository.listReported();
  return {
    entries: rows.map((r) => ({
      ...presentEntry(r),
      reports: r.reports.map((p) => ({ reason: p.reason, reportedAt: new Date(p.reported_at).toISOString() })),
    })),
  };
}

/** Admin: put a checked entry back on the Radar. */
async function restoreEntry(rawId) {
  if (!(await radarRepository.restore(parseEntryId(rawId)))) throw new NotFoundError("Radar Entry not found");
  return { restored: true };
}

function parseLimit(raw) {
  if (raw === undefined || raw === "") return 20;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new ValidationError("limit must be a positive integer");
  return Math.min(n, 100);
}

module.exports = { relatedProductsFor, ingestAll, listEntries, reportEntry, listReported, restoreEntry, titleOverlap, parseLimit, loadSources, isVerbatim };
