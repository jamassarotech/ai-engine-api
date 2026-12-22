// Connection settings for the throwaway test Postgres (shared by setup and workers).
// Read lazily from the environment: global setup picks a free port and a unique
// container name per run, so several test runs (other branches, other worktrees)
// can use Docker at the same time without killing each other's database.
module.exports = {
  IMAGE: "postgres:15",
  HOST: "127.0.0.1",
  NAME: "ai_engine_test",
  USER: "postgres",
  PASSWORD: "test",
  get CONTAINER() {
    return process.env.TEST_DB_CONTAINER || "ai-engine-api-test-pg";
  },
  get PORT() {
    return parseInt(process.env.TEST_DB_PORT || "54329", 10);
  },
};
