const axios = require("axios");
const config = require("../config");
const { ProviderError } = require("../utils/errors");
const { normalizeFeed } = require("./feed.normalize");

/**
 * Feed provider: reads an approved Radar Source's RSS/Atom feed. It fetches the feed URL only;
 * it never scrapes pages or follows item links.
 * Redirects are followed only within the feed's own host and the Source's approved domains,
 * over http(s), so a feed cannot bounce the server to an internal or unapproved address.
 * @param {string} feedUrl
 * @param {{allowedDomains?: string[]}} [options]
 * @returns {Promise<Array<{title: string, url: string, publishedAt: string|null, text: string}>>}
 */
async function fetchFeed(feedUrl, { allowedDomains = [] } = {}) {
  const allowed = [new URL(feedUrl).hostname, ...allowedDomains].map((d) => d.toLowerCase().replace(/^www\./, ""));
  const permits = (host) => {
    const h = host.toLowerCase().replace(/^www\./, "");
    return allowed.some((d) => h === d || h.endsWith(`.${d}`));
  };
  try {
    const { data } = await axios.get(feedUrl, {
      timeout: config.requestTimeout,
      responseType: "text",
      maxContentLength: 5 * 1024 * 1024,
      maxRedirects: 3,
      beforeRedirect: (options) => {
        if (!["http:", "https:"].includes(options.protocol) || !permits(options.hostname)) {
          throw new Error(`Redirect to ${options.protocol}//${options.hostname} is not allowed`);
        }
      },
      headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
    });
    return normalizeFeed(String(data));
  } catch (error) {
    throw new ProviderError(`Failed to read feed ${feedUrl}`, "feed", error);
  }
}

module.exports = { fetchFeed };
