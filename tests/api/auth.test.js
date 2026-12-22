const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const outside = require("../support/outside-services");

const SITE = "https://deal-advisor.example.app";

const requestLink = (email) => request(app).post("/api/auth/magic-link").send({ email });

// The sign-in token the shopper would receive: parsed from the link in the (faked) email.
function lastEmail() {
  const calls = outside.email.sendEmail.calls;
  const [message] = calls[calls.length - 1];
  const match = message.text.match(/https?:\/\/\S+/);
  const link = new URL(match[0]);
  return { message, link, token: link.searchParams.get("token") };
}

const verify = (token, anonymousUserId) =>
  request(app).post("/api/auth/verify").send({ token, anonymousUserId });

async function signIn(email = "ana@example.com", anonymousUserId) {
  await requestLink(email);
  const res = await verify(lastEmail().token, anonymousUserId);
  return res.body.sessionToken;
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe("Magic-link sign-in", () => {
  test("requesting a link emails the shopper a link to the site; opening it signs them in", async () => {
    const res = await requestLink("Ana@Example.com");

    expect(res.status).toBe(202);
    expect(outside.email.sendEmail.calls).toHaveLength(1);
    const { message, link } = lastEmail();
    expect(message.to).toBe("ana@example.com");
    expect(link.origin).toBe(SITE);
    expect(link.pathname).toBe("/auth/verify");

    const verified = await verify(lastEmail().token);
    expect(verified.status).toBe(200);
    expect(verified.body.user.email).toBe("ana@example.com");
    expect(typeof verified.body.sessionToken).toBe("string");

    const me = await request(app).get("/api/auth/me").set(bearer(verified.body.sessionToken));
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ email: "ana@example.com" });
  });

  describe("return target", () => {
    const cases = require("../fixtures/return-path-cases.json");

    const linkFor = async (returnTo) => {
      const res = await request(app).post("/api/auth/magic-link").send({ email: "ana@example.com", returnTo });
      expect(res.status).toBe(202);
      return lastEmail().link;
    };

    test("a same-site path is carried in the emailed link", async () => {
      const link = await linkFor("/products/oled-tv?tab=offers");
      expect(link.searchParams.get("next")).toBe("/products/oled-tv?tab=offers");
      expect(link.searchParams.get("token")).toBeTruthy();
    });

    test.each(cases.reject.map((v) => [JSON.stringify(v).slice(0, 40), v]))("shared hostile value %s is ignored", async (_name, value) => {
      const link = await linkFor(value);
      expect(link.searchParams.has("next")).toBe(false);
    });

    test.each(cases.accept.map((v) => [v, v]))("shared safe value %s is carried, query string included", async (_name, value) => {
      expect((await linkFor(value)).searchParams.get("next")).toBe(value);
    });

    test.each([
      ["another site", "https://evil.example/phish"],
      ["a protocol-relative URL", "//evil.example"],
      ["a backslash trick", "/\\evil.example"],
      ["a non-path value", "javascript:alert(1)"],
      ["a relative value", "products/x"],
      ["a control character", "/a\nb"],
      ["a too-long value", "/" + "a".repeat(600)],
      ["an auth page", "/auth/signin"],
      ["a non-string", 42],
    ])("%s is ignored and the link has no return target", async (_name, value) => {
      const link = await linkFor(value);
      expect(link.searchParams.has("next")).toBe(false);
      expect(link.searchParams.get("token")).toBeTruthy();
    });
  });

  test("a link works only once", async () => {
    await requestLink("ana@example.com");
    const { token } = lastEmail();

    expect((await verify(token)).status).toBe(200);
    expect((await verify(token)).status).toBe(400);
  });

  test("a link expires", async () => {
    const original = config.loginTokenTtlMinutes;
    config.loginTokenTtlMinutes = 0;
    try {
      await requestLink("ana@example.com");
    } finally {
      config.loginTokenTtlMinutes = original;
    }

    expect((await verify(lastEmail().token)).status).toBe(400);
  });

  test("an unknown token is refused and an invalid email is rejected without sending mail", async () => {
    expect((await verify("not-a-real-token")).status).toBe(400);
    expect((await requestLink("not-an-email")).status).toBe(400);
    expect(outside.email.sendEmail.calls).toHaveLength(0);
  });

  test("signing in again with the same email reaches the same account", async () => {
    const first = await signIn("ana@example.com");
    const second = await signIn("ana@example.com");
    const a = await request(app).get("/api/auth/me").set(bearer(first));
    const b = await request(app).get("/api/auth/me").set(bearer(second));

    expect(a.body.user.id).toBe(b.body.user.id);
  });

  test("signing out ends the session", async () => {
    const session = await signIn();
    expect((await request(app).post("/api/auth/sign-out").set(bearer(session))).status).toBe(204);

    expect((await request(app).get("/api/auth/me").set(bearer(session))).status).toBe(401);
  });

  test("an expired or missing session is not signed in", async () => {
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    expect((await request(app).get("/api/auth/me").set(bearer("nope"))).status).toBe(401);

    const original = config.sessionTtlDays;
    config.sessionTtlDays = 0;
    let session;
    try {
      session = await signIn();
    } finally {
      config.sessionTtlDays = original;
    }
    expect((await request(app).get("/api/auth/me").set(bearer(session))).status).toBe(401);
  });
});

describe("Search history and accounts", () => {
  const ANON = "550e8400-e29b-41d4-a716-446655440000";
  const search = (query, userId, session) => {
    const req = request(app).post("/api/search").send({ query, userId });
    return session ? req.set(bearer(session)) : req;
  };
  const history = (userId, session) => {
    const req = request(app).get(`/api/users/${userId}/searches`);
    return session ? req.set(bearer(session)) : req;
  };

  test("anonymous history moves to the account on first sign-in", async () => {
    await search("is lg c4 worth it", ANON);

    const session = await signIn("ana@example.com", ANON);
    const me = await request(app).get("/api/auth/me").set(bearer(session));
    const mine = await history(me.body.user.id, session);

    expect(mine.status).toBe(200);
    expect(mine.body.searches.map((s) => s.slug)).toEqual(["is-lg-c4-worth-it"]);
    expect((await history(ANON)).body.searches).toHaveLength(0);
  });

  test("an account's history is private to that account", async () => {
    const ana = await signIn("ana@example.com");
    const anaId = (await request(app).get("/api/auth/me").set(bearer(ana))).body.user.id;
    const bob = await signIn("bob@example.com");

    expect((await history(anaId)).status).toBe(401);
    expect((await history(anaId, bob)).status).toBe(403);
    expect((await history(anaId, ana)).status).toBe(200);
  });

  test("searching while signed in is recorded on the account, and nobody can search as another account", async () => {
    const ana = await signIn("ana@example.com");
    const anaId = (await request(app).get("/api/auth/me").set(bearer(ana))).body.user.id;
    const bob = await signIn("bob@example.com");

    await search("is lg c4 worth it", undefined, ana);
    expect((await history(anaId, ana)).body.searches).toHaveLength(1);

    expect((await search("best oled tv", anaId)).status).toBe(401);
    expect((await search("best oled tv", anaId, bob)).status).toBe(403);
  });

  test("anonymous history cannot be taken over by claiming another account's id", async () => {
    const ana = await signIn("ana@example.com");
    const anaId = (await request(app).get("/api/auth/me").set(bearer(ana))).body.user.id;
    await search("is lg c4 worth it", undefined, ana);

    await signIn("bob@example.com", anaId);

    expect((await history(anaId, ana)).body.searches).toHaveLength(1);
  });

  test("history requires a valid userId and honours offset", async () => {
    expect((await history("session-1234")).status).toBe(400);
    await search("is lg c4 worth it", ANON);
    const res = await request(app).get(`/api/users/${ANON}/searches?limit=1&offset=1`);
    expect(res.body.searches).toHaveLength(0);
    expect(res.body.total).toBe(1);
  });
});
