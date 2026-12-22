const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const net = require("net");
const { Client } = require("pg");
const db = require("./test-db");

const MIGRATIONS_DIR = path.join(__dirname, "../../src/db/migrations");

function docker(...args) {
  return execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"] }).toString();
}

async function waitForPostgres() {
  const deadline = Date.now() + 60000;
  for (;;) {
    const client = new Client({
      host: db.HOST, port: db.PORT, database: db.NAME, user: db.USER, password: db.PASSWORD,
    });
    try {
      await client.connect();
      await client.query("SELECT 1");
      await client.end();
      return;
    } catch (err) {
      await client.end().catch(() => {});
      if (Date.now() > deadline) throw new Error(`Test Postgres never became ready: ${err.message}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

module.exports = async () => {
  // Run the whole suite on a host that is not on UTC, so time zone mistakes show up as failures.
  process.env.TZ = process.env.TEST_TZ || "Pacific/Auckland";

  // Unique container and free port per run (unless the caller pins a port),
  // so concurrent runs never share or remove each other's database.
  if (!process.env.TEST_DB_PORT) process.env.TEST_DB_PORT = String(await freePort());
  if (!process.env.TEST_DB_CONTAINER) {
    process.env.TEST_DB_CONTAINER = `ai-engine-api-test-pg-${process.pid}-${Date.now()}`;
  }

  try {
    docker(
      "run", "-d", "--rm", "--name", db.CONTAINER,
      "-p", `${db.PORT}:5432`,
      "-e", `POSTGRES_PASSWORD=${db.PASSWORD}`,
      "-e", `POSTGRES_DB=${db.NAME}`,
      db.IMAGE,
    );
  } catch (err) {
    throw new Error(
      `Could not start the test Postgres with Docker (is the daemon running, is port ${db.PORT} free? ` +
      `Override with TEST_DB_PORT): ${err.stderr || err.message}`,
    );
  }

  // The postgres image restarts once during init, so wait until it really accepts connections.
  await waitForPostgres();

  const client = new Client({
    host: db.HOST, port: db.PORT, database: db.NAME, user: db.USER, password: db.PASSWORD,
  });
  await client.connect();
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    await client.query(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
  }
  await client.end();
};
