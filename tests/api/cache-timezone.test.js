const request = require("supertest");
const app = require("../../src/app");
const { pool } = require("../../src/db/connection");

const search = () => request(app).post("/api/search").send({ query: "is lg c4 worth it" });

// Every app query runs in a transaction whose session time zone is the one currently chosen.
const realQuery = pool.query.bind(pool);
let zone = null;
beforeEach(() => {
  pool.query = async (...args) => {
    if (!zone) return realQuery(...args);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL TIME ZONE '${zone}'`);
      const out = await client.query(...args);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  };
});
afterEach(() => { pool.query = realQuery; zone = null; });

describe("Research Report cache age does not depend on the database session time zone", () => {
  test("a Report written under one session time zone is still fresh when read under a zone 25 hours away", async () => {
    zone = "Pacific/Pago_Pago"; // UTC-11
    expect((await search()).body.metadata.cached).toBe(false);

    zone = "Pacific/Kiritimati"; // UTC+14
    expect((await search()).body.metadata.cached).toBe(true);
  });

  test("the 24 hour window holds in the opposite direction too", async () => {
    zone = "Pacific/Kiritimati";
    await search();
    zone = "Pacific/Pago_Pago";
    expect((await search()).body.metadata.cached).toBe(true);

    await realQuery("UPDATE query_results SET generated_at = generated_at - INTERVAL '25 hours'");
    expect((await search()).body.metadata.cached).toBe(false);
  });
});
