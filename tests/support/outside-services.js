/**
 * Registry of every outside service replaced at the provider boundary.
 *
 * To add a new one (shopping aggregator, portal feeds, ...):
 *   1. add tests/support/fakes/<name>.js exporting { <providerFunction>: createFake(defaultImpl) }
 *   2. add one line to `registry` below
 *   3. add one jest.mock line in setup-after-env.js pointing at the real provider module
 * Existing tests do not change.
 */
const registry = {
  youtube: require("./fakes/youtube"),
  reddit: require("./fakes/reddit"),
  openai: require("./fakes/openai"),
  email: require("./fakes/email"),
  shopping: require("./fakes/shopping"),
  feed: require("./fakes/feed"),
};

function resetAll() {
  for (const service of Object.values(registry)) {
    for (const fake of Object.values(service)) fake.reset();
  }
}

// What a provider module should export under test: its functions, backed by the fakes.
function providerModule(name) {
  const service = registry[name];
  return Object.fromEntries(Object.entries(service).map(([fn, fake]) => [fn, fake.fn]));
}

module.exports = { ...registry, resetAll, providerModule };
