const { execFileSync } = require("child_process");
const db = require("./test-db");

module.exports = async () => {
  try {
    execFileSync("docker", ["rm", "-f", db.CONTAINER], { stdio: "ignore" });
  } catch (_) { /* already gone */ }
};
