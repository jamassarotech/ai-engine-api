const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");

const search = (query) => request(app).post("/api/search").send({ query });
const vendorOrder = (offers) => offers.map((o) => o.vendor);

describe("Affiliate disclosure and neutral Vendor ranking", () => {
  const configured = { ...config.affiliateVendors };
  afterEach(() => {
    config.affiliateVendors = { ...configured };
  });

  test("an Offer from a Vendor configured as affiliate is flagged; others are not", async () => {
    const res = await search("is lg c4 worth it");
    const flags = Object.fromEntries(res.body.products[0].offers.map((o) => [o.vendor, o.isAffiliate]));

    expect(flags).toEqual({
      "B&H Photo": false,
      "Best Buy": true,
      Walmart: false,
      Crutchfield: true,
    });
  });

  test("the Product endpoint and a cached report flag affiliate Offers too", async () => {
    await search("is lg c4 worth it");
    const page = await request(app).get("/api/products/lg-c4-oled");
    const cached = await request(app).get("/api/search/is-lg-c4-worth-it");

    for (const offers of [page.body.offers, cached.body.products[0].offers]) {
      expect(offers.find((o) => o.vendor === "Best Buy").isAffiliate).toBe(true);
      expect(offers.find((o) => o.vendor === "B&H Photo").isAffiliate).toBe(false);
    }
  });

  test("affiliate status follows configuration, not stored data", async () => {
    await search("is lg c4 worth it");
    config.affiliateVendors = { Walmart: 0.01 };

    const res = await request(app).get("/api/products/lg-c4-oled");
    const flagged = res.body.offers.filter((o) => o.isAffiliate).map((o) => o.vendor);

    expect(flagged).toEqual(["Walmart"]);
  });

  test("changing a commission never changes Vendor order", async () => {
    await search("is lg c4 worth it");
    const before = vendorOrder((await request(app).get("/api/products/lg-c4-oled")).body.offers);
    expect(before).toEqual(["B&H Photo", "Best Buy", "Walmart", "Crutchfield"]);

    const commissions = [
      { "Best Buy": 0, Crutchfield: 0 },
      { "Best Buy": 0.01, Crutchfield: 0.5 },
      { "Best Buy": 0.9, Crutchfield: 0.9, "B&H Photo": 0.001, Walmart: 0.99 },
    ];
    for (const affiliateVendors of commissions) {
      config.affiliateVendors = affiliateVendors;
      const page = await request(app).get("/api/products/lg-c4-oled");
      expect(vendorOrder(page.body.offers)).toEqual(before);
    }
  });
});
