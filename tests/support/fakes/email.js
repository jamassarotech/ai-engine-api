const { createFake } = require("./create-fake");

// Email delivery is never real under test: sendEmail records the message instead.
module.exports = {
  sendEmail: createFake(async () => ({ id: "fake-email-id" })),
};
