const request = require("supertest");
const app = require("../../src/app");
const outside = require("../support/outside-services");

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

async function signIn(email) {
  await request(app).post("/api/auth/magic-link").send({ email });
  const calls = outside.email.sendEmail.calls;
  const [message] = calls[calls.length - 1];
  const token = new URL(message.text.match(/https?:\/\/\S+/)[0]).searchParams.get("token");
  const res = await request(app).post("/api/auth/verify").send({ token });
  return res.body.sessionToken;
}

// The Research Report is opened (and therefore saved) by its slug.
const REPORT_SLUG = "is-lg-c4-worth-it";
const report = () => request(app).post("/api/search").send({ query: "is lg c4 worth it" });
const save = (token, type, slug) =>
  request(app).post("/api/saved").set(bearer(token)).send({ type, slug });
const list = (token) => request(app).get("/api/saved").set(bearer(token));

describe("Saved Research", () => {
  let ana;
  const slug = REPORT_SLUG;

  beforeEach(async () => {
    ana = await signIn("ana@example.com");
    await report();
  });

  test("a shopper can save a Research Report and sees it with confidence and source count", async () => {
    const res = await save(ana, "report", slug);
    expect(res.status).toBe(201);

    const items = (await list(ana)).body.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "report", slug, confidence: "high" });
    expect(items[0].sourceCount).toBeGreaterThan(0);
    expect(items[0].title).toEqual(expect.any(String));
    expect(items[0].savedAt).toEqual(expect.any(String));
  });

  test("a shopper can save a Product", async () => {
    const res = await save(ana, "product", "lg-c4-oled");
    expect(res.status).toBe(201);

    const items = (await list(ana)).body.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "product", slug: "lg-c4-oled", title: "LG C4 OLED" });
  });

  test("saving the same item twice keeps one saved item", async () => {
    await save(ana, "report", slug);
    const again = await save(ana, "report", slug);

    expect(again.status).toBe(200);
    expect((await list(ana)).body.items).toHaveLength(1);
  });

  test("a shopper can unsave an item", async () => {
    await save(ana, "report", slug);
    await save(ana, "product", "lg-c4-oled");

    const res = await request(app).delete(`/api/saved/report/${slug}`).set(bearer(ana));
    expect(res.status).toBe(204);

    const items = (await list(ana)).body.items;
    expect(items.map((i) => i.type)).toEqual(["product"]);
  });

  test("the newest saved item comes first", async () => {
    await save(ana, "report", slug);
    await save(ana, "product", "lg-c4-oled");

    const items = (await list(ana)).body.items;
    expect(items.map((i) => i.type)).toEqual(["product", "report"]);
  });

  test("a shopper never sees another shopper's saved items", async () => {
    const bob = await signIn("bob@example.com");
    await save(ana, "report", slug);
    await save(ana, "product", "lg-c4-oled");

    expect((await list(bob)).body.items).toEqual([]);
    expect((await list(ana)).body.items).toHaveLength(2);
  });

  test("a shopper cannot unsave another shopper's saved item", async () => {
    const bob = await signIn("bob@example.com");
    await save(ana, "report", slug);

    const res = await request(app).delete(`/api/saved/report/${slug}`).set(bearer(bob));
    expect(res.status).toBe(404);
    expect((await list(ana)).body.items).toHaveLength(1);
  });

  test("two shoppers can save the same item independently", async () => {
    const bob = await signIn("bob@example.com");
    await save(ana, "report", slug);
    await save(bob, "report", slug);
    await request(app).delete(`/api/saved/report/${slug}`).set(bearer(bob));

    expect((await list(ana)).body.items).toHaveLength(1);
    expect((await list(bob)).body.items).toHaveLength(0);
  });

  test("saving requires signing in", async () => {
    expect((await request(app).get("/api/saved")).status).toBe(401);
    expect((await request(app).post("/api/saved").send({ type: "report", slug })).status).toBe(401);
    expect((await request(app).delete(`/api/saved/report/${slug}`)).status).toBe(401);
    expect((await list("not-a-session")).status).toBe(401);
  });

  test("unknown items and bad requests are rejected", async () => {
    expect((await save(ana, "report", "nope")).status).toBe(404);
    expect((await save(ana, "product", "nope")).status).toBe(404);
    expect((await save(ana, "banana", slug)).status).toBe(400);
    expect((await save(ana, "report", undefined)).status).toBe(400);
  });
});
