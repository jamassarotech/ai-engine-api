const fs = require("fs");
const path = require("path");
const { createFake } = require("./create-fake");
const { normalizeFeed } = require("../../../src/providers/feed.normalize");

// Raw RSS/Atom fixtures by feed URL; the real normalizer turns them into items. Never live.
const FIXTURES = {
  "https://feeds.test/samsung.xml": "radar-feed-samsung.xml",
  "https://feeds.test/example.atom": "radar-feed-example.atom",
  "https://feeds.test/apple.xml": "radar-feed-apple.xml",
  "https://feeds.test/verge.xml": "radar-feed-verge.xml",
  "https://feeds.test/lg.xml": "radar-feed-lg.xml",
};
const read = (name) => fs.readFileSync(path.join(__dirname, "../../fixtures", name), "utf8");

module.exports = {
  fetchFeed: createFake(async (feedUrl) => {
    if (!FIXTURES[feedUrl]) throw new Error(`no feed fixture for ${feedUrl}`);
    return normalizeFeed(read(FIXTURES[feedUrl]));
  }),
};
