const fs = require("fs");
const config = require("../config");
const logger = require("../utils/logger");
const clock = require("../utils/clock");
const feedProvider = require("../providers/feed.provider");
const openaiProvider = require("../providers/openai.provider");
const radarRepository = require("../repositories/radar.repository");
const crypto = require("crypto");
const { ValidationError, NotFoundError } = require("../utils/errors");

/**
 * Radar Service (ADR 0002). Entries publish automatically; the guardrails are enforced here,
 * in code, AFTER the model call:
 *   1. the cited source URL must be the feed item and sit on an approved portal domain;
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

/** Approved portals, read from the config file on every run (adding one needs no code change). */
function loadPortals() {
  const parsed = JSON.parse(fs.readFileSync(config.radarPortalsFile, "utf8"));
  return (Array.isArray(parsed) ? parsed : parsed.portals || []).map((p) => ({
    ...p,
    domains: (p.domains && p.domains.length ? p.domains : [hostOf(p.feedUrl)]).map((d) => d.toLowerCase().replace(/^www\./, "")),
  }));
}

function isApproved(url, portals) {
  const host = hostOf(url);
  if (!host) return false;
  return portals.some((p) => p.domains.some((d) => host === d || host.endsWith(`.${d}`)));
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
 * Find an existing entry (same Category, within the time window, from another portal) that the
 * new item very likely repeats: the deterministic title detector proposes, the model confirms.
 */
async function findDuplicate(item, portal, categoryId) {
  const candidates = await radarRepository.findMergeCandidates({
    categoryId,
    publishedAt: item.publishedAt || clock.now().toISOString(),
    windowHours: config.radarMergeWindowHours,
  });
  const ranked = candidates
    .filter((c) => !c.portals.includes(portal.name))
    .map((c) => ({ c, score: titleOverlap(item.title, c.title) }))
    .filter((x) => x.score >= config.radarMergeMinOverlap)
    .sort((a, b) => b.score - a.score);
  for (const { c } of ranked) {
    const verdict = await openaiProvider.confirmRadarDuplicate(item, c);
    if (verdict && verdict.sameStory === true) return c;
  }
  return null;
}

/**
 * Handle one feed item. @returns {"published"|"merged"|"skipped"|"rejected"}
 */
async function processItem(item, portal, portals, ids) {
  // Guardrail 1 (before spending a model call): the item itself must be on an approved portal.
  if (!isApproved(item.url, portals)) return "rejected";
  if (await radarRepository.sourceUrlExists(item.url)) return "skipped";

  // Same story already published by another portal: cite this source on that entry instead.
  const duplicate = await findDuplicate(item, portal, ids.categoryId);
  if (duplicate) return (await radarRepository.addSource(duplicate.id, portal.name, item.url)) ? "merged" : "skipped";

  const brands = ids.brandId ? [] : ids.knownBrands;
  const draft = await openaiProvider.writeRadarEntry(item, portal, { brands });

  // Guardrail 1 (after): the entry must cite the item we read, and that source must be approved.
  if (!draft || draft.sourceUrl !== item.url || !isApproved(draft.sourceUrl, portals)) return "rejected";

  // Guardrail 2: the summary restates the source and adds nothing.
  const summary = squash(draft.summary || "");
  if (!summary) return "rejected";
  const verdict = await openaiProvider.verifyRadarSummary(summary, item);
  if (!verdict || verdict.addsClaims !== false) return "rejected";

  // Guardrail 3: a quote must be verbatim in the source, otherwise it is dropped (the entry stays).
  const quote = isVerbatim(draft.quote, `${item.title}\n${item.text}`) ? squash(draft.quote) : null;

  // Brand: the portal's own, else named in the title, else the model's proposal. Only Brands known
  // to the Category are ever accepted.
  let brandId = ids.brandId;
  if (!brandId) {
    const proposed = typeof draft.brand === "string" ? brands.find((b) => b.slug === draft.brand.trim().toLowerCase()) : null;
    brandId = (detectBrand(item, brands) || proposed || {}).id ?? null;
  }

  const inserted = await radarRepository.insertEntry({
    categoryId: ids.categoryId,
    brandId,
    title: item.title,
    summary,
    quote,
    sourcePortal: portal.name,
    sourceUrl: item.url,
    publishedAt: item.publishedAt || clock.now().toISOString(),
  });
  return inserted ? "published" : "skipped";
}

/**
 * Read every approved portal feed and publish new Radar Entries. Idempotent per source URL.
 * @returns {Promise<{portals: number, failedPortals: number, considered: number, published: number, merged: number, skipped: number, rejected: number, failed: number}>}
 */
async function ingestAll() {
  const portals = loadPortals();
  const result = { portals: portals.length, failedPortals: 0, considered: 0, published: 0, merged: 0, skipped: 0, rejected: 0, failed: 0 };

  for (const portal of portals) {
    try {
      const categoryId = await radarRepository.findCategoryId(portal.category);
      if (!categoryId) throw new Error(`unknown Category "${portal.category}"`);
      const brandId = portal.brand ? await radarRepository.findBrandId(portal.brand) : null;
      const knownBrands = brandId ? [] : await radarRepository.listCategoryBrands(portal.category);
      const items = (await feedProvider.fetchFeed(portal.feedUrl))
        .slice()
        .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
        .slice(0, config.radarMaxItemsPerPortal);

      for (const item of items) {
        result.considered++;
        try {
          result[await processItem(item, portal, portals, { categoryId, brandId, knownBrands })]++;
        } catch (error) {
          result.failed++;
          logger.error("Radar item failed", { portal: portal.name, url: item.url, error: error.message });
        }
      }
    } catch (error) {
      result.failedPortals++;
      logger.error("Radar portal failed", { portal: portal.name, error: error.message });
    }
  }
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

module.exports = { ingestAll, listEntries, reportEntry, listReported, restoreEntry, titleOverlap, parseLimit, loadPortals, isVerbatim };
