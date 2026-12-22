const http = require("http");

// The feed provider itself (not the fake): a redirect may only stay on the feed's own host or the
// Source's approved domains.
const { fetchFeed } = jest.requireActual("../../src/providers/feed.provider");

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title><item><title>Hello</title><link>https://example.com/a</link><description>Body.</description></item></channel></rss>`;

let server;
let port;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/same-host") return res.writeHead(302, { Location: `http://127.0.0.1:${port}/feed` }).end();
    if (req.url === "/other-host") return res.writeHead(302, { Location: `http://localhost:${port}/feed` }).end();
    if (req.url === "/other-scheme") return res.writeHead(302, { Location: "file:///etc/passwd" }).end();
    res.writeHead(200, { "Content-Type": "application/rss+xml" }).end(RSS);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

describe("feed fetching and redirects", () => {
  test("a redirect within the feed's own host is followed", async () => {
    const items = await fetchFeed(`http://127.0.0.1:${port}/same-host`);
    expect(items.map((i) => i.title)).toEqual(["Hello"]);
  });

  test("a redirect to a host that is not approved is refused", async () => {
    await expect(fetchFeed(`http://127.0.0.1:${port}/other-host`)).rejects.toThrow(/Failed to read feed/);
  });

  test("a redirect to an approved domain of the Source is followed", async () => {
    const items = await fetchFeed(`http://127.0.0.1:${port}/other-host`, { allowedDomains: ["localhost"] });
    expect(items).toHaveLength(1);
  });

  test("a redirect to another scheme is refused", async () => {
    await expect(fetchFeed(`http://127.0.0.1:${port}/other-scheme`, { allowedDomains: ["localhost"] })).rejects.toThrow(/Failed to read feed/);
  });
});
