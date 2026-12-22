/**
 * Builds a fake for one outside-service function.
 * - `fake.fn` is what the provider module exports in tests.
 * - `fake.calls` records every call's arguments.
 * - `fake.use(impl)` swaps the behaviour for the current test; `reset()` restores the default.
 */
function createFake(defaultImpl) {
  const state = { impl: defaultImpl, calls: [] };
  return {
    fn: async (...args) => {
      state.calls.push(args);
      return state.impl(...args);
    },
    get calls() { return state.calls; },
    use(impl) { state.impl = impl; },
    fail(message = "fixture failure") {
      state.impl = async () => { throw new Error(message); };
    },
    reset() { state.impl = defaultImpl; state.calls = []; },
  };
}

module.exports = { createFake };
