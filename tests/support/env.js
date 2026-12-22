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
