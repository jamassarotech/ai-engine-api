const http = require("http");

/**
 * supertest, but every request of a test file goes to ONE listening server instead of a new
 * throwaway server (and port) per request. Hundreds of short-lived listeners per run made
 * connections flaky on a busy machine ("connect ETIMEDOUT 127.0.0.1:<port>", "socket hang up",
 * or a request landing on another test run's server that had reused the port).
 */
const real = jest.requireActual("supertest");
let server = null;

function sharedServer() {
  if (!server) {
    server = http.createServer(require("../../src/app"));
    server.listen(0, "127.0.0.1");
  }
  return server;
}

function request(app) {
  return real(typeof app === "function" ? sharedServer() : app);
}
Object.assign(request, real);

/**
 * Resolves once the shared server is accepting connections. Awaited before the first test of a
 * file: supertest reads server.address() when a request starts and, finding none, would start
 * (and later close) a server of its own, which is exactly the churn this module avoids.
 */
request.ready = () =>
  new Promise((resolve) => {
    const s = sharedServer();
    if (s.listening) resolve();
    else s.once("listening", resolve);
  });

/** Called after the last test of a file. */
request.closeShared = () =>
  new Promise((resolve) => {
    if (!server) return resolve();
    const done = server;
    server = null;
    if (done.closeAllConnections) done.closeAllConnections();
    done.close(() => resolve());
  });

module.exports = request;
