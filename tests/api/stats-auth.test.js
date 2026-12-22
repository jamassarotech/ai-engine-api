const request = require("supertest");
const app = require("../../src/app");

const endpoints = ["cost", "budget", "logs", "queries", "errors"];

describe.each(endpoints)("GET /api/stats/%s", (name) => {
  const url = `/api/stats/${name}`;

  test("refuses a caller with no credentials", async () => {
    const res = await request(app).get(url);
    expect(res.status).toBe(401);
    expect(res.body.cost).toBeUndefined();
  });

  test("refuses a wrong credential", async () => {
    const res = await request(app).get(url).set("Authorization", "Bearer nope");
    expect(res.status).toBe(401);
  });

  test("returns data with the valid credential", async () => {
    const res = await request(app).get(url).set("Authorization", "Bearer test-stats-key");
    expect(res.status).toBe(200);
  });
});
