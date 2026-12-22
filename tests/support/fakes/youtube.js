const { createFake } = require("./create-fake");
const videos = require("../../fixtures/youtube-lg-c4.json");

module.exports = {
  search: createFake(async () => videos),
};
