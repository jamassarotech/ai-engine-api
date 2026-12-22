const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const clock = require("../../src/utils/clock");
const outside = require("../support/outside-services");
const { pool } = require("../../src/db/connection");

const MIN = 60 * 1000;
const T0 = new Date("2026-01-10T12:00:00Z").getTime();
// The limiter remembers clients between tests, so each test uses its own addresses
const original = { ...config };

const search = () => request(app).post("/api/search").send({ query: "is lg c4 worth it" });
const views = async () =>
  Number((await pool.query("SELECT COALESCE(SUM(views), 0) AS v FROM product_view_counts")).rows[0].v);
const visit = (ip, ua = "Mozilla/5.0 (X11) Firefox/130") =>
  request(app).get("/api/products/lg-c4-oled").set("X-Forwarded-For", ip).set("User-Agent", ua);

describe("Product page view counting", () => {
  beforeEach(async () => {
    clock.setNow(T0);
    config.viewCountDedupeMinutes = 60;
    outside.shopping.searchOffers.use(async () => []);
    await search();
    await pool.query("DELETE FROM product_view_counts");
  });
  afterEach(() => {
    Object.assign(config, original);
    clock.reset();
  });

  test("rendering or re-reading a Research Report does not count as a Product view", async () => {
    await search();
    await search();
    expect(await views()).toBe(0);
  });

  test("the same client reading a Product page again within the window counts once", async () => {
    await visit("203.0.113.1");
    await visit("203.0.113.1");
    await visit("203.0.113.1");
    expect(await views()).toBe(1);

    clock.setNow(T0 + 61 * MIN);
    await visit("203.0.113.1");
    expect(await views()).toBe(2);
  });

  test("different clients each count", async () => {
    await visit("203.0.113.21");
    await visit("203.0.113.22");
    expect(await views()).toBe(2);
  });

  test("HEAD requests and bots are not counted, yet the page is served", async () => {
    await request(app).head("/api/products/lg-c4-oled").set("X-Forwarded-For", "203.0.113.3");
    for (const ua of ["Googlebot/2.1 (+http://www.google.com/bot.html)", "curl/8.4.0", "Slackbot-LinkExpanding 1.0"]) {
      expect((await visit("203.0.113.4", ua)).status).toBe(200);
    }
    expect(await views()).toBe(0);
  });

  test("a loop of requests from one client cannot move the ranking", async () => {
    for (let i = 0; i < 20; i++) await visit("203.0.113.5");
    expect(await views()).toBe(1);
  });

  test("a failure to count never breaks the page", async () => {
    await pool.query("ALTER TABLE product_view_counts RENAME TO product_view_counts_x");
    try {
      expect((await visit("203.0.113.6")).status).toBe(200);
    } finally {
      await pool.query("ALTER TABLE product_view_counts_x RENAME TO product_view_counts");
    }
  });
});
