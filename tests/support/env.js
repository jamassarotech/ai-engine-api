// Runs in every test worker before any module is loaded.
// Points the app at the throwaway test database; never reads real API keys.
const db = require("./test-db");

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.DB_HOST = db.HOST;
process.env.DB_PORT = String(db.PORT);
process.env.DB_NAME = db.NAME;
process.env.DB_USER = db.USER;
process.env.DB_PASSWORD = db.PASSWORD;
process.env.DB_CONNECTION_TIMEOUT = "10000";
// Fake keys so nothing complains; the providers are replaced anyway.
process.env.YOUTUBE_API_KEY = "test-key-not-real";
process.env.OPENAI_API_KEY = "test-key-not-real";
process.env.DOTENV_CONFIG_QUIET = "true";
// Lock-down configuration used by tests/api/lock-down.test.js
process.env.ALLOWED_ORIGINS = "http://localhost:3001,https://deal-advisor.example.app";
process.env.STATS_API_KEY = "test-stats-key";
// Vendors whose links are affiliate links, with their commission rates (tests/api/affiliate.test.js)
process.env.AFFILIATE_VENDORS = "Best Buy:0.04,Crutchfield:0.02";

process.env.SITE_URL = "https://deal-advisor.example.app";

// Approved Radar portals used by tests/api/radar.test.js (feed fixtures only, never live)
process.env.RADAR_PORTALS_FILE = require("path").join(__dirname, "../fixtures/radar-portals.json");

// Tests count every view and never serve cached lists; the tests that exercise those limits set them back
process.env.VIEW_COUNT_DEDUPE_MINUTES = "0";
process.env.SHORT_CACHE_TTL_MINUTES = "0";
