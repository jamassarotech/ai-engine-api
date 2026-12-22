// Connection settings for the throwaway test Postgres (shared by setup and workers).
module.exports = {
  CONTAINER: process.env.TEST_DB_CONTAINER || "ai-engine-api-test-pg",
  IMAGE: "postgres:15",
  HOST: "127.0.0.1",
  PORT: parseInt(process.env.TEST_DB_PORT || "54329", 10),
  NAME: "ai_engine_test",
  USER: "postgres",
  PASSWORD: "test",
};
