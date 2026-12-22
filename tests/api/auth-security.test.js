const { Writable } = require("stream");
const winston = require("winston");
const request = require("supertest");
const app = require("../../src/app");
const config = require("../../src/config");
const logger = require("../../src/utils/logger");
const clock = require("../../src/utils/clock");

const requestLink = (email, ip) => {
  const req = request(app).post("/api/auth/magic-link").send({ email });
  return ip ? req.set("X-Forwarded-For", ip) : req;
};

const original = { ...config };
afterEach(() => Object.assign(config, original));

describe("secrets never reach the logs", () => {
  test("a failed request does not log the sign-in token, anonymous id or email", async () => {
    let captured = "";
    const transport = new winston.transports.Stream({
      level: "error",
      stream: new Writable({ write(chunk, enc, done) { captured += chunk.toString(); done(); } }),
    });
    logger.add(transport);
    try {
      // 400: the anonymous id is not a UUID, so the error handler logs the request
      const res = await request(app)
        .post("/api/auth/verify")
        .set("Authorization", "Bearer session-secret-value")
        .send({ token: "magic-secret-token-123", anonymousUserId: "not-a-uuid", email: "ana@example.com" });
      expect(res.status).toBe(400);
    } finally {
      logger.remove(transport);
    }

    expect(captured).toContain("Request error"); // the entry was written...
    expect(captured).not.toContain("magic-secret-token-123"); // ...without the secrets
    expect(captured).not.toContain("session-secret-value");
    expect(captured).not.toContain("ana@example.com");
    expect(captured).not.toContain("not-a-uuid");
  });
});

describe("email delivery in production", () => {
  const { sendEmail } = jest.requireActual("../../src/providers/email.provider");
  const message = { to: "ana@example.com", subject: "s", text: "link" };

  test("the console provider refuses to run in production", async () => {
    config.nodeEnv = "production";
    config.emailProvider = "console";
    await expect(sendEmail(message)).rejects.toThrow(/not allowed in production/);
  });

  test("production without a RESEND_API_KEY is a clear configuration error", async () => {
    config.nodeEnv = "production";
    config.emailProvider = "resend";
    config.resendApiKey = "";
    await expect(sendEmail(message)).rejects.toThrow(/RESEND_API_KEY/);
  });
});

describe("rate limit on sign-in link requests", () => {
  test("one email can ask for only a few links in the window", async () => {
    config.authLinkMaxPerEmail = 3;
    for (let i = 0; i < 3; i++) expect((await requestLink("ana@example.com")).status).toBe(202);

    const blocked = await requestLink("ana@example.com");

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    // another address is unaffected
    expect((await requestLink("bob@example.com")).status).toBe(202);
  });

  test("one client IP can ask for only so many links in the window", async () => {
    config.authLinkMaxPerIp = 2;
    expect((await requestLink("a@example.com", "203.0.113.7")).status).toBe(202);
    expect((await requestLink("b@example.com", "203.0.113.7")).status).toBe(202);
    expect((await requestLink("c@example.com", "203.0.113.7")).status).toBe(429);
    expect((await requestLink("c@example.com", "203.0.113.8")).status).toBe(202);
  });

  test("the limit lifts when the window has passed", async () => {
    config.authLinkMaxPerEmail = 1;
    config.authLinkWindowMinutes = 15;
    const t0 = Date.parse("2026-01-10T12:00:00Z");
    clock.setNow(t0);
    expect((await requestLink("ana@example.com")).status).toBe(202);
    expect((await requestLink("ana@example.com")).status).toBe(429);

    clock.setNow(t0 + 16 * 60 * 1000);

    expect((await requestLink("ana@example.com")).status).toBe(202);
  });
});
