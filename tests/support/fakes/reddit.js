const { createFake } = require("./create-fake");
const posts = require("../../fixtures/reddit-lg-c4.json");

module.exports = {
  search: createFake(async () => posts),
};
