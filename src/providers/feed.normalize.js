const { XMLParser } = require("fast-xml-parser");

/**
 * Turns an RSS 2.0 or Atom document into Radar source items. Pure; no network.
 * @returns {Array<{title: string, url: string, publishedAt: string|null, text: string}>}
 */

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  processEntities: true,
  trimValues: true,
});

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Plain text of a feed field (which may be HTML): tags removed, entities decoded, whitespace collapsed. */
function toText(value) {
  if (value == null) return "";
  const raw = typeof value === "object" ? value["#text"] ?? "" : String(value);
  return decode(String(raw).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function linkOf(entry) {
  const link = entry.link;
  if (typeof link === "string") return link.trim();
  const links = Array.isArray(link) ? link : link ? [link] : [];
  const pick = links.find((l) => typeof l === "object" && (!l["@_rel"] || l["@_rel"] === "alternate")) || links[0];
  if (!pick) return "";
  return typeof pick === "string" ? pick.trim() : String(pick["@_href"] || pick["#text"] || "").trim();
}

function isoDate(value) {
  if (!value) return null;
  const d = new Date(toText(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function normalizeFeed(xml) {
  const doc = parser.parse(xml);
  const rssItems = doc.rss?.channel?.item;
  const atomEntries = doc.feed?.entry;
  const list = [].concat(rssItems || atomEntries || []);
  return list
    .map((e) => ({
      title: toText(e.title),
      url: linkOf(e),
      publishedAt: isoDate(e.pubDate || e.published || e.updated || e["dc:date"]),
      text: toText(e["content:encoded"] || e.content || e.description || e.summary),
    }))
    .filter((i) => i.title && i.url);
}

module.exports = { normalizeFeed, toText };
