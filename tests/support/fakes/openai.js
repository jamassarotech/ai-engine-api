const { createFake } = require("./create-fake");
const completion = require("../../fixtures/openai-lg-c4.json");

module.exports = {
  generateAnalysis: createFake(async () => JSON.parse(JSON.stringify(completion))),
};
