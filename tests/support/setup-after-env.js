const http = require("http");
const https = require("https");
const { pool } = require("../../src/db/connection");

// supertest starts a throwaway server on a random port for every request. Node's default agent keeps
// sockets alive, and a pooled socket can outlive its server: when another process (a parallel test
// run in another worktree) is then given the same port, the next request lands on THAT app, which
// answers 404 or with someone else's data. Never reuse a connection in tests.
http.globalAgent = new http.Agent({ keepAlive: false });
https.globalAgent = new https.Agent({ keepAlive: false });
const outside = require("./outside-services");

// Replace the outside services at the provider boundary (jest hoists these above the requires).
jest.mock("../../src/providers/youtube.provider", () => require("./outside-services").providerModule("youtube"));
jest.mock("../../src/providers/reddit.provider", () => require("./outside-services").providerModule("reddit"));
jest.mock("../../src/providers/openai.provider", () => require("./outside-services").providerModule("openai"));
jest.mock("../../src/providers/email.provider", () => require("./outside-services").providerModule("email"));
jest.mock("../../src/providers/shopping.provider", () => require("./outside-services").providerModule("shopping"));
jest.mock("../../src/providers/feed.provider", () => require("./outside-services").providerModule("feed"));

// One listening server per test file for supertest (see shared-supertest.js)
jest.mock("supertest", () => require("./shared-supertest"));

const clock = require("../../src/utils/clock");
const rateLimit = require("../../src/middleware/rateLimit");

beforeEach(() => {
  outside.resetAll();
  clock.reset();
  rateLimit.resetAll();
});

// Clean database between tests: wipe every table the migrations created.
beforeEach(async () => {
  const { rows } = await pool.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  );
  // Reference data seeded by migrations (Categories, Brands, product types) survives the wipe.
  const REFERENCE = ["categories", "brands", "product_types", "category_brands", "category_starter_questions"];
  rows.splice(0, rows.length, ...rows.filter((r) => !REFERENCE.includes(r.tablename)));
  if (rows.length > 0) {
    const names = rows.map((r) => `"${r.tablename}"`).join(", ");
    await pool.query(`TRUNCATE ${names} RESTART IDENTITY CASCADE`);
  }
});

beforeAll(() => require("supertest").ready());

afterAll(async () => {
  await require("supertest").closeShared();
  await pool.end();
});
