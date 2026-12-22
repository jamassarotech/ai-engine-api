const fs = require("fs");
const path = require("path");
const { createFake } = require("./create-fake");
const { normalizeFeed } = require("../../../src/providers/feed.normalize");

// Raw RSS/Atom fixtures by feed URL; the real normalizer turns them into items. Never live.
const FIXTURES = {
  "https://feeds.test/samsung.xml": "radar-feed-samsung.xml",
  "https://feeds.test/rtings.atom": "radar-feed-rtings.atom",
};
const read = (name) => fs.readFileSync(path.join(__dirname, "../../fixtures", name), "utf8");

module.exports = {
  fetchFeed: createFake(async (feedUrl) => {
    if (!FIXTURES[feedUrl]) throw new Error(`no feed fixture for ${feedUrl}`);
    return normalizeFeed(read(FIXTURES[feedUrl]));
  }),
};
