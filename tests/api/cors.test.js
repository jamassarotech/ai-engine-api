const request = require("supertest");
const app = require("../../src/app");

const SITE = "https://deal-advisor.example.app";

describe("CORS", () => {
  test("a browser request from the Deal Advisor site is allowed", async () => {
    const res = await request(app).get("/health").set("Origin", SITE);

    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe(SITE);
  });

  test("the local dev frontend is allowed", async () => {
    const res = await request(app).get("/health").set("Origin", "http://localhost:3001");

    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3001");
  });

  test("a browser request from another origin is refused", async () => {
    const res = await request(app).get("/health").set("Origin", "https://evil.example.com");

    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test("a search from another origin is refused, from the site it works", async () => {
    const refused = await request(app).post("/api/search").set("Origin", "https://evil.example.com").send({ query: "is lg c4 worth it" });
    const allowed = await request(app).post("/api/search").set("Origin", SITE).send({ query: "is lg c4 worth it" });

    expect(refused.status).toBe(403);
    expect(allowed.status).toBe(200);
  });

  test("a preflight from the site succeeds and one from another origin is refused", async () => {
    const ok = await request(app)
      .options("/api/search")
      .set("Origin", SITE)
      .set("Access-Control-Request-Method", "POST");
    const bad = await request(app)
      .options("/api/search")
      .set("Origin", "https://evil.example.com")
      .set("Access-Control-Request-Method", "POST");

    expect(ok.status).toBeLessThan(300);
    expect(ok.headers["access-control-allow-origin"]).toBe(SITE);
    expect(bad.status).toBe(403);
  });

  test.each([
    ["PUT", "/api/tracked/some-product"],
    ["DELETE", "/api/tracked/some-product"],
    ["DELETE", "/api/saved/product/some-product"],
    ["POST", "/api/search/stream"],
  ])("a preflight for %s %s from the site lists the method as allowed", async (method, path) => {
    const res = await request(app)
      .options(path)
      .set("Origin", SITE)
      .set("Access-Control-Request-Method", method);

    expect(res.status).toBeLessThan(300);
    const allowed = res.headers["access-control-allow-methods"].split(/,\s*/);
    expect(allowed).toEqual(expect.arrayContaining([method, "OPTIONS"]));
  });

  test("a request without an Origin (server to server, health checks) still works", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
  });
});
