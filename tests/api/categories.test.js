const request = require("supertest");
const app = require("../../src/app");
const outside = require("../support/outside-services");
const { normalizeShoppingResults } = require("../../src/providers/shopping.normalize");

const search = (query) => request(app).post("/api/search").send({ query });

// Make the AI report recommend these Products (with the classification it was asked for).
function recommend(...recs) {
  const completion = JSON.parse(JSON.stringify(require("../fixtures/openai-lg-c4.json")));
  completion.analysis.recommendations = recs.map((r) => ({ summary: "ok", score: 80, ...r }));
  outside.openai.agentStep.useReport(completion.analysis);
  outside.shopping.searchOffers.use(async () => []);
}

describe("Categories", () => {
  test("lists the Categories, with their product types and leading Brands", async () => {
    const res = await request(app).get("/api/categories");

    expect(res.status).toBe(200);
    expect(res.body.map((c) => c.slug)).toEqual(["tvs", "tech", "video-games"]);
    const [tvs, tech] = res.body;
    expect(tech.name).toBe("Tech");
    expect(tech.productTypes.map((t) => t.slug)).toEqual(["laptops", "smartphones"]);
    expect(tvs.brands.map((b) => b.name)).toEqual(expect.arrayContaining(["Samsung", "LG"]));
    expect(tech.brands.map((b) => b.name)).toEqual(expect.arrayContaining(["Apple", "Samsung"]));
  });

  test("each Category carries its starter questions, in list and detail", async () => {
    const list = await request(app).get("/api/categories");
    for (const c of list.body) {
      expect(c.starterQuestions.length).toBeGreaterThanOrEqual(3);
      c.starterQuestions.forEach((q) => expect(typeof q).toBe("string"));
    }
    const tvs = await request(app).get("/api/categories/tvs");
    expect(tvs.body.starterQuestions).toEqual(list.body[0].starterQuestions);
    expect(tvs.body.starterQuestions).toContain("Best OLED under $1500");
  });

  test("an unknown Category is a 404", async () => {
    expect((await request(app).get("/api/categories/nope")).status).toBe(404);
  });

  test("a Category with no Products yet returns an empty list", async () => {
    const res = await request(app).get("/api/categories/tvs");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ slug: "tvs", name: "TVs", products: [] });
  });

  test("Products named in a report are classified from the report and listed in their Category", async () => {
    recommend(
      { name: "Samsung S90D OLED", brand: "Samsung", category: "tvs", productType: "tvs" },
      { name: "MacBook Air M3", brand: "Apple", category: "tech", productType: "laptops" },
    );
    await search("best oled and laptop");

    const tvs = await request(app).get("/api/categories/tvs");
    expect(tvs.body.products).toEqual([
      expect.objectContaining({ slug: "samsung-s90d-oled", name: "Samsung S90D OLED", brand: "Samsung", productType: "TVs" }),
    ]);
    const tech = await request(app).get("/api/categories/tech");
    expect(tech.body.products.map((p) => [p.name, p.brand, p.productType])).toEqual([
      ["MacBook Air M3", "Apple", "Laptops"],
    ]);
  });

  test("a listed Product carries its lowest stored price and store count, or null with no Offers", async () => {
    await search("is lg c4 worth it");
    const page = await request(app).get("/api/products/lg-c4-oled");
    const prices = page.body.offers.map((o) => o.price);

    const tvs = await request(app).get("/api/categories/tvs");
    const [listed] = tvs.body.products;
    expect(listed.bestPrice).toMatchObject({ price: Math.min(...prices), currency: "USD", stores: prices.length });
    expect(new Date(listed.bestPrice.checkedAt).getTime()).not.toBeNaN();
    expect(listed.image).toEqual({ url: "https://images.example/lg-c4-front.jpg", alt: "LG C4 OLED" });
  });

  test("the best price is the cheapest Offer in stock, not an out-of-stock one", async () => {
    outside.shopping.searchOffers.use(async () =>
      normalizeShoppingResults(require("../fixtures/shopping-lg-c4.json")).map((o) =>
        o.vendor === "B&H Photo" ? { ...o, availability: "out_of_stock" } : o,
      ),
    );
    await search("is lg c4 worth it");

    const tvs = await request(app).get("/api/categories/tvs");
    expect(tvs.body.products[0].bestPrice).toMatchObject({ price: 1296.99, availability: "in_stock", stores: 4 });
  });

  test("when every Offer is out of stock the best price is the cheapest one, marked out of stock", async () => {
    outside.shopping.searchOffers.use(async () =>
      normalizeShoppingResults(require("../fixtures/shopping-lg-c4.json")).map((o) => ({ ...o, availability: "out_of_stock" })),
    );
    await search("is lg c4 worth it");

    const tvs = await request(app).get("/api/categories/tvs");
    expect(tvs.body.products[0].bestPrice).toMatchObject({ price: 1196.99, availability: "out_of_stock" });
  });

  test("a Product with no Offers lists with no best price", async () => {
    outside.shopping.searchOffers.use(async () => []);
    await search("is lg c4 worth it");

    const tvs = await request(app).get("/api/categories/tvs");
    expect(tvs.body.products[0].bestPrice).toBeNull();
  });

  test("falls back to the Query when the report gives no classification", async () => {
    // default fixture recommends "LG C4 OLED" with no brand, category or product type
    await search("is lg c4 worth it");

    const res = await request(app).get("/api/categories/tvs");
    expect(res.body.products).toEqual([
      expect.objectContaining({ name: "LG C4 OLED", brand: "LG", productType: "TVs" }),
    ]);
  });

  test("the Query supplies the Brand when the Product name lacks it", async () => {
    recommend({ name: "C4 55 inch" });
    await search("is lg c4 worth it");

    const res = await request(app).get("/api/categories/tvs");
    expect(res.body.products).toEqual([expect.objectContaining({ name: "C4 55 inch", brand: "LG" })]);
  });

  test("a Product that could not be classified stays valid and is in no Category", async () => {
    recommend({ name: "Acme Widget 3000" });
    const res = await search("acme widget review");

    expect(res.status).toBe(200);
    expect(res.body.products[0].slug).toBe("acme-widget-3000");
    expect((await request(app).get("/api/products/acme-widget-3000")).status).toBe(200);
    expect((await request(app).get("/api/categories/tvs")).body.products).toEqual([]);
    expect((await request(app).get("/api/categories/tech")).body.products).toEqual([]);
  });

  test("filters a Category's Products by Brand and by product type", async () => {
    recommend(
      { name: "MacBook Air M3", brand: "Apple", category: "tech", productType: "laptops" },
      { name: "iPhone 15", brand: "Apple", category: "tech", productType: "smartphones" },
      { name: "Galaxy S24", brand: "Samsung", category: "tech", productType: "smartphones" },
    );
    await search("best laptops and phones");
    const names = async (qs) =>
      (await request(app).get(`/api/categories/tech${qs}`)).body.products.map((p) => p.name).sort();

    expect(await names("")).toEqual(["Galaxy S24", "MacBook Air M3", "iPhone 15"]);
    expect(await names("?brand=apple")).toEqual(["MacBook Air M3", "iPhone 15"]);
    expect(await names("?type=smartphones")).toEqual(["Galaxy S24", "iPhone 15"]);
    expect(await names("?brand=apple&type=smartphones")).toEqual(["iPhone 15"]);
    expect(await names("?brand=lg")).toEqual([]);
  });

  test("a Product's own endpoint reports its Brand, Category and product type", async () => {
    recommend({ name: "Galaxy S24", brand: "Samsung", category: "tech", productType: "smartphones" });
    await search("best phones");

    const res = await request(app).get("/api/products/galaxy-s24");
    expect(res.body).toMatchObject({
      brand: { slug: "samsung", name: "Samsung" },
      category: { slug: "tech", name: "Tech" },
      productType: { slug: "smartphones", name: "Smartphones" },
    });
  });

  test("migrations can be re-run without duplicating the seed data", async () => {
    const sql = require("fs").readFileSync(
      require("path").join(__dirname, "../../src/db/migrations/050_categories_brands_product_types.sql"), "utf8");
    const { pool } = require("../../src/db/connection");
    await pool.query(sql);
    await pool.query(sql);

    const res = await request(app).get("/api/categories");
    expect(res.body).toHaveLength(3);
    expect(res.body[1].productTypes).toHaveLength(2);
  });
});
