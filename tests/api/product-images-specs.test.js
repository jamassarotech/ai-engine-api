const request = require("supertest");
const app = require("../../src/app");
const outside = require("../support/outside-services");

const search = (query) => request(app).post("/api/search").send({ query });
const page = (slug = "lg-c4-oled") => request(app).get(`/api/products/${slug}`);

const offer = (extra = {}) => ({
  title: "LG C4 OLED",
  vendor: "Best Buy",
  price: 1296.99,
  currency: "USD",
  availability: "in_stock",
  url: "https://www.bestbuy.example/lg-c4",
  modelNumber: "OLED55C4PUA",
  gtin: null,
  ...extra,
});

describe("Product page images and specifications", () => {
  test("a Product shows the images of its matched Offers, once each, with alt text", async () => {
    await search("is lg c4 worth it");
    const res = await page();

    expect(res.status).toBe(200);
    expect(res.body.images.map((i) => i.url).sort()).toEqual([
      "https://images.example/lg-c4-front.jpg",
      "https://images.example/lg-c4-side.jpg",
    ]);
    for (const image of res.body.images) expect(image.alt).toContain("LG C4 OLED");
  });

  test("images of Offers that were not matched to the Product, and non-web links, are not stored", async () => {
    await search("is lg c4 worth it");
    const urls = (await page()).body.images.map((i) => i.url);

    expect(urls).not.toContain("https://images.example/soundbar-bundle.jpg");
    expect(urls.some((u) => u.startsWith("javascript:"))).toBe(false);
  });

  test("key specifications are a labelled list, first value per label, only stored values", async () => {
    await search("is lg c4 worth it");
    const res = await page();

    expect(res.body.specs).toEqual([
      { label: "Screen size", value: "55 in" },
      { label: "Panel type", value: "OLED" },
      { label: "Refresh rate", value: "120 Hz" },
    ]);
  });

  test("a Product whose Offers carry no images or specs has empty lists", async () => {
    outside.shopping.searchOffers.use(async () => [offer()]);
    await search("is lg c4 worth it");
    const res = await page();

    expect(res.body.images).toEqual([]);
    expect(res.body.specs).toEqual([]);
  });

  test("a refresh with empty data does not overwrite stored images and specs", async () => {
    await search("is lg c4 worth it");
    outside.shopping.searchOffers.use(async () => [offer()]);
    await request(app)
      .post("/api/admin/refresh-offers")
      .set("Authorization", "Bearer test-stats-key");

    const res = await page();
    expect(res.body.images).toHaveLength(2);
    expect(res.body.specs).toHaveLength(3);
  });

  test("a refresh with partial new data adds to the stored images and specs, new values winning per label", async () => {
    await search("is lg c4 worth it");
    outside.shopping.searchOffers.use(async () => [
      offer({
        image: "https://images.example/new.jpg",
        specs: [{ label: "Refresh rate", value: "144 Hz" }, { label: "HDMI ports", value: "4" }],
      }),
    ]);
    await request(app)
      .post("/api/admin/refresh-offers")
      .set("Authorization", "Bearer test-stats-key");

    const res = await page();
    expect(res.body.images.map((i) => i.url).sort()).toEqual([
      "https://images.example/lg-c4-front.jpg",
      "https://images.example/lg-c4-side.jpg",
      "https://images.example/new.jpg",
    ]);
    expect(res.body.specs).toEqual([
      { label: "Screen size", value: "55 in" },
      { label: "Panel type", value: "OLED" },
      { label: "Refresh rate", value: "144 Hz" },
      { label: "HDMI ports", value: "4" },
    ]);
  });

  test("images and specs are capped in number and in length", async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ label: `Spec ${i}`, value: `${i}` }));
    outside.shopping.searchOffers.use(async () => [
      offer({ image: `https://images.example/${"a".repeat(2100)}.jpg`, specs: [...many, { label: "Long", value: "x".repeat(201) }] }),
      ...Array.from({ length: 10 }, (_, i) => offer({ vendor: `V${i}`, image: `https://images.example/${i}.jpg` })),
    ]);
    await search("is lg c4 worth it");
    const res = await page();

    expect(res.body.images.length).toBeLessThanOrEqual(6);
    expect(res.body.images.every((i) => i.url.length <= 2048)).toBe(true);
    expect(res.body.specs).toHaveLength(12);
    expect(res.body.specs.some((s) => s.label === "Long")).toBe(false);
  });
});
