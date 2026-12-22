const request = require("supertest");
const app = require("../../src/app");
const outside = require("../support/outside-services");
const { normalizeShoppingResults } = require("../../src/providers/shopping.normalize");

const item = (source, link, price) => ({
  title: "LG C4 OLED",
  model_number: "OLED55C4PUA",
  link,
  source,
  price: "USD " + price,
  extracted_price: price,
});

test("Offers whose link is not http or https are dropped", async () => {
  outside.shopping.searchOffers.use(async () => normalizeShoppingResults({
    shopping_results: [
      item("Crutchfield", "https://www.crutchfield.example/lg-c4", 1399),
      item("Evil One", "javascript:alert(1)", 900),
      item("Evil Two", "data:text/html;base64,PHNjcmlwdD4=", 800),
      item("Evil Three", "//no-scheme.example/x", 700),
      item("Plain Http", "http://www.plain.example/lg-c4", 1500),
    ],
  }));

  const res = await request(app).post("/api/search").send({ query: "is lg c4 worth it" });

  expect(res.status).toBe(200);
  expect(res.body.products[0].offers.map((o) => o.vendor).sort()).toEqual(["Crutchfield", "Plain Http"]);
  expect(res.body.products[0].offers.every((o) => /^https?:\/\//.test(o.url))).toBe(true);
});
