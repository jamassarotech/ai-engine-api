/**
 * Jest config for the API test harness.
 * Tests live in tests/api and call the Express app over HTTP (supertest)
 * against a real throwaway Postgres started by globalSetup.
 */
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/tests/api/**/*.test.js"],
  globalSetup: "<rootDir>/tests/support/global-setup.js",
  globalTeardown: "<rootDir>/tests/support/global-teardown.js",
  setupFiles: ["<rootDir>/tests/support/env.js"],
  setupFilesAfterEnv: ["<rootDir>/tests/support/setup-after-env.js"],
  // One shared database: run test files serially.
  maxWorkers: 1,
  testTimeout: 20000,
};
