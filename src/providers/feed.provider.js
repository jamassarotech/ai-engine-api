const axios = require("axios");
const config = require("../config");
const { ProviderError } = require("../utils/errors");
const { normalizeFeed } = require("./feed.normalize");

/**
 * Feed provider: reads an approved portal's RSS/Atom feed. It fetches the feed URL only;
 * it never scrapes pages or follows item links.
 * @param {string} feedUrl
 * @returns {Promise<Array<{title: string, url: string, publishedAt: string|null, text: string}>>}
 */
async function fetchFeed(feedUrl) {
  try {
    const { data } = await axios.get(feedUrl, {
      timeout: config.requestTimeout,
      responseType: "text",
      maxContentLength: 5 * 1024 * 1024,
      headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
    });
    return normalizeFeed(String(data));
  } catch (error) {
    throw new ProviderError(`Failed to read feed ${feedUrl}`, "feed", error);
  }
}

module.exports = { fetchFeed };
