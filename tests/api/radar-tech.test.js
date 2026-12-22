const path = require("path");
const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");

const AUTH = { Authorization: "Bearer test-stats-key" };
const ingest = () => request(app).post("/api/admin/ingest-radar").set(AUTH);
const list = (qs = "") => request(app).get(`/api/radar${qs}`);

let original;
beforeEach(() => {
  original = config.radarPortalsFile;
  config.radarPortalsFile = path.join(__dirname, "../fixtures/radar-portals-tech.json");
});
afterEach(() => {
  config.radarPortalsFile = original;
});

const bySource = (entries, part) => entries.find((e) => e.sourceUrl.includes(part));

describe("Tech portals and Brand on the Radar", () => {
  test("Tech portal fixtures produce Tech Radar Entries", async () => {
    await ingest();
    const { entries } = (await list("?category=tech")).body;
    expect(entries.map((e) => e.sourcePortal).sort()).toEqual(["Apple Newsroom", "The Verge", "The Verge", "The Verge"]);
    expect(entries.every((e) => e.category.slug === "tech")).toBe(true);
  });

  test("a brand-specific portal sets the Brand", async () => {
    await ingest();
    const { entries } = (await list("?category=tech")).body;
    expect(bySource(entries, "macbook-air").brand).toEqual({ slug: "apple", name: "Apple" });
  });

  test("a Brand named in an entry from a general portal is detected", async () => {
    await ingest();
    const { entries } = (await list("?category=tech")).body;
    expect(bySource(entries, "pixel-11-camera").brand).toEqual({ slug: "google", name: "Google" });
  });

  test("the model may propose a Brand from the Category's known Brands", async () => {
    outside.openai.writeRadarEntry.use(async (item) => ({
      summary: item.text.split(/(?<=\.)\s/)[0],
      quote: null,
      sourceUrl: item.url,
      brand: item.url.includes("gaming-laptop") ? "dell" : item.url.includes("prototype-tablet") ? "acme" : null,
    }));
    await ingest();
    const { entries } = (await list("?category=tech")).body;
    expect(bySource(entries, "gaming-laptop").brand).toEqual({ slug: "dell", name: "Dell" });
    expect(bySource(entries, "prototype-tablet").brand).toBeNull(); // unknown Brand is not accepted
    const verge = outside.openai.writeRadarEntry.calls.find((c) => c[1].name === "The Verge");
    const known = verge[2].brands.map((b) => b.slug);
    expect(known).toContain("apple");
    expect(known).not.toContain("sony"); // Sony is not a known Tech Brand
  });

  test("a known Brand the model proposes is ignored when the item never names it", async () => {
    outside.openai.writeRadarEntry.use(async (item) => ({
      summary: item.text.split(/(?<=\.)\s/)[0],
      quote: null,
      sourceUrl: item.url,
      brand: "dell", // known to the Category, but the prototype tablet item does not mention Dell
    }));
    await ingest();
    const { entries } = (await list("?category=tech")).body;
    expect(bySource(entries, "prototype-tablet").brand).toBeNull();
  });

  test("a Brand the model proposes that is not known to the Category is ignored", async () => {
    outside.openai.writeRadarEntry.use(async (item) => ({
      summary: item.text.split(/(?<=\.)\s/)[0],
      quote: null,
      sourceUrl: item.url,
      brand: "sony",
    }));
    await ingest();
    const { entries } = (await list("?category=tech")).body;
    expect(bySource(entries, "prototype-tablet").brand).toBeNull();
  });

  test("the Radar can be filtered by Brand, alone or with Category", async () => {
    await ingest();
    expect((await list("?brand=google")).body.entries.map((e) => e.sourceUrl)).toEqual([
      "https://www.theverge.com/2026/12/16/pixel-11-camera",
    ]);
    expect((await list("?brand=apple&category=tech")).body.entries).toHaveLength(1);
    expect((await list("?brand=apple&category=tvs")).body.entries).toEqual([]);
    expect((await list("?brand=lg")).body.entries.map((e) => e.brand.slug)).toEqual(["lg"]);
  });
});

describe("Radar Entries linked to Products and Research Reports", () => {
  const search = (query) => request(app).post("/api/search").send({ query });

  test("an entry about a Product we hold links to its Product page and Research Report", async () => {
    const report = await search("is lg c4 worth it");
    expect(report.status).toBe(200);
    await ingest();

    const { entries } = (await list("?category=tvs")).body;
    const entry = bySource(entries, "lg-c4-price-cut");
    expect(entry.relatedProducts).toEqual([{ slug: "lg-c4-oled", name: "LG C4 OLED" }]);
    expect(entry.relatedReports).toHaveLength(1);
    expect(entry.relatedReports[0]).toEqual({ slug: "is-lg-c4-worth-it", title: expect.any(String) });
    expect(entry.relatedReports[0].title.length).toBeGreaterThan(0);
  });

  test("an entry that names no Product we hold has no links", async () => {
    await search("is lg c4 worth it");
    await ingest();
    const { entries } = (await list()).body;
    const other = bySource(entries, "hisense-mini-led");
    expect(other.relatedProducts).toEqual([]);
    expect(other.relatedReports).toEqual([]);
    expect(bySource(entries, "macbook-air").relatedProducts).toEqual([]);
  });

  test("a Product from another Brand is not linked even if its name appears", async () => {
    await search("is lg c4 worth it");
    outside.openai.writeRadarEntry.use(async (item) => ({
      summary: "Apple notes the LG C4 in passing.",
      quote: null,
      sourceUrl: item.url,
    }));
    outside.openai.verifyRadarSummary.use(async () => ({ addsClaims: false, unsupported: [] }));
    await ingest();
    const { entries } = (await list("?brand=apple")).body;
    expect(entries[0].relatedProducts).toEqual([]);
  });
});
