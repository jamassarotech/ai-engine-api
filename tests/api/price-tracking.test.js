const request = require("supertest");
const app = require("../../src/app");
const clock = require("../../src/utils/clock");
const outside = require("../support/outside-services");
const { normalizeShoppingResults } = require("../../src/providers/shopping.normalize");

const HOUR = 3600 * 1000;
const T0 = new Date("2026-01-10T12:00:00Z").getTime();
const ADMIN = { Authorization: "Bearer test-stats-key" };
const bearer = (t) => ({ Authorization: `Bearer ${t}` });

async function signIn(email) {
  await request(app).post("/api/auth/magic-link").send({ email });
  const calls = outside.email.sendEmail.calls;
  const token = new URL(calls[calls.length - 1][0].text.match(/https?:\/\/\S+/)[0]).searchParams.get("token");
  const res = await request(app).post("/api/auth/verify").send({ token });
  return res.body.sessionToken;
}

const search = () => request(app).post("/api/search").send({ query: "is lg c4 worth it" });
const track = (session, slug = "lg-c4-oled") => {
  const req = request(app).put(`/api/tracked/${slug}`);
  return session ? req.set(bearer(session)) : req;
};
const untrack = (session) => request(app).delete("/api/tracked/lg-c4-oled").set(bearer(session));
const tracked = (session) => request(app).get("/api/tracked").set(bearer(session));
const activity = (session) => request(app).get("/api/tracked/activity").set(bearer(session));
const refresh = () => request(app).post("/api/admin/refresh-offers").set(ADMIN);

// The aggregator now charges `delta` more for every Offer.
function aggregatorPricesUp(delta) {
  const response = require("../fixtures/shopping-lg-c4.json");
  outside.shopping.searchOffers.use(async () =>
    normalizeShoppingResults(response).map((o) => ({ ...o, price: o.price + delta })),
  );
}

// Alert emails, i.e. everything sent that is not a sign-in link.
const alerts = () => outside.email.sendEmail.calls.map((c) => c[0]).filter((m) => !m.text.includes("/auth/verify"));

describe("Price tracking and alerts", () => {
  beforeEach(() => clock.setNow(T0));

  test("a signed-in shopper can track and stop tracking a Product", async () => {
    await search();
    const ana = await signIn("ana@example.com");

    expect((await track(ana)).status).toBe(200);
    expect((await track(ana)).status).toBe(200); // idempotent
    let list = await tracked(ana);
    expect(list.body.products).toEqual([expect.objectContaining({ slug: "lg-c4-oled", name: "LG C4 OLED" })]);

    expect((await untrack(ana)).status).toBe(204);
    expect((await tracked(ana)).body.products).toEqual([]);
  });

  test("tracking requires sign-in and a known Product", async () => {
    await search();
    const ana = await signIn("ana@example.com");
    expect((await track(null)).status).toBe(401);
    expect((await request(app).get("/api/tracked")).status).toBe(401);
    expect((await request(app).get("/api/tracked/activity")).status).toBe(401);
    expect((await track(ana, "nope")).status).toBe(404);
  });

  test("a refresh that lowers the best Offer sends one alert to the tracking shopper, never twice", async () => {
    await search();
    const ana = await signIn("ana@example.com");
    await track(ana);
    clock.setNow(T0 + 2 * HOUR);
    aggregatorPricesUp(-100);

    await refresh();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].to).toBe("ana@example.com");
    expect(alerts()[0].text).toContain("LG C4 OLED");
    expect(alerts()[0].text).toContain("1096.99");
    expect(alerts()[0].text).toContain("1196.99");

    clock.setNow(T0 + 4 * HOUR);
    await refresh();
    expect(alerts()).toHaveLength(1);
  });

  test("a price rise or an unchanged price sends nothing, and a later drop alerts again", async () => {
    await search();
    const ana = await signIn("ana@example.com");
    await track(ana);

    clock.setNow(T0 + 2 * HOUR);
    await refresh();
    aggregatorPricesUp(50);
    clock.setNow(T0 + 4 * HOUR);
    await refresh();
    expect(alerts()).toHaveLength(0);

    aggregatorPricesUp(0);
    clock.setNow(T0 + 6 * HOUR);
    await refresh();
    expect(alerts()).toHaveLength(1);
  });

  test("a tracked Product is refreshed even when nobody has viewed it", async () => {
    await search();
    const ana = await signIn("ana@example.com");
    await track(ana);
    const calls = outside.shopping.searchOffers.calls.length;

    clock.setNow(T0 + 30 * 24 * HOUR);
    const run = await refresh();
    expect(run.body).toMatchObject({ considered: 1, refreshed: 1 });
    expect(outside.shopping.searchOffers.calls).toHaveLength(calls + 1);

    await untrack(ana);
    clock.setNow(T0 + 60 * 24 * HOUR);
    expect((await refresh()).body).toMatchObject({ considered: 0 });
  });

  test("alerts go only to shoppers tracking the Product, and not after they stop", async () => {
    await search();
    const ana = await signIn("ana@example.com");
    const bob = await signIn("bob@example.com");
    const cy = await signIn("cy@example.com");
    await track(ana);
    await track(bob);
    await untrack(bob);
    clock.setNow(T0 + 2 * HOUR);
    aggregatorPricesUp(-100);

    await refresh();

    expect(alerts().map((m) => m.to)).toEqual(["ana@example.com"]);
    expect(cy).toBeTruthy();
  });

  test("a shopper only sees their own tracking and price activity", async () => {
    await search();
    const ana = await signIn("ana@example.com");
    const bob = await signIn("bob@example.com");
    await track(ana);
    clock.setNow(T0 + 2 * HOUR);
    aggregatorPricesUp(-100);
    await refresh();

    expect((await tracked(bob)).body.products).toEqual([]);
    expect((await activity(bob)).body.activity).toEqual([]);
    expect((await activity(ana)).body.activity.length).toBeGreaterThan(0);
    // Bob stopping "his" tracking of the same Product does not affect Ana
    expect((await untrack(bob)).status).toBe(204);
    expect((await tracked(ana)).body.products).toHaveLength(1);
  });

  test("price activity lists price changes since tracking began, newest first, from stored history", async () => {
    await search();
    const ana = await signIn("ana@example.com");
    await track(ana);
    clock.setNow(T0 + 2 * HOUR);
    aggregatorPricesUp(-100);
    await refresh();
    clock.setNow(T0 + 3 * HOUR);
    await refresh(); // no change: no activity

    const res = await activity(ana);
    expect(res.status).toBe(200);
    expect(res.body.activity).toHaveLength(4);
    expect(res.body.activity.find((a) => a.vendor === "B&H Photo")).toEqual({
      product: { slug: "lg-c4-oled", name: "LG C4 OLED" },
      vendor: "B&H Photo",
      previousPrice: 1196.99,
      price: 1096.99,
      change: -100,
      currency: "USD",
      changedAt: "2026-01-10T14:00:00.000Z",
    });
  });

  test("price changes from before tracking began are not activity", async () => {
    await search();
    clock.setNow(T0 + 2 * HOUR);
    aggregatorPricesUp(-100);
    await refresh();
    clock.setNow(T0 + 3 * HOUR);
    const ana = await signIn("ana@example.com");
    await track(ana);

    expect((await activity(ana)).body.activity).toEqual([]);
  });
});
