const { pool } = require("../../src/db/connection");
const outside = require("./outside-services");

// Replace the outside services at the provider boundary (jest hoists these above the requires).
jest.mock("../../src/providers/youtube.provider", () => require("./outside-services").providerModule("youtube"));
jest.mock("../../src/providers/reddit.provider", () => require("./outside-services").providerModule("reddit"));
jest.mock("../../src/providers/openai.provider", () => require("./outside-services").providerModule("openai"));
jest.mock("../../src/providers/email.provider", () => require("./outside-services").providerModule("email"));
jest.mock("../../src/providers/shopping.provider", () => require("./outside-services").providerModule("shopping"));
jest.mock("../../src/providers/feed.provider", () => require("./outside-services").providerModule("feed"));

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

afterAll(async () => {
  await pool.end();
});
