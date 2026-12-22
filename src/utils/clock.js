/**
 * Injectable clock. Production code reads time through `now()`; tests call `setNow` to control it.
 */
const realNow = () => new Date();
let current = realNow;

module.exports = {
  now: () => current(),
  /** @param {Date|number|string|(() => Date)} value fixed instant, or a function returning one */
  setNow(value) {
    current = typeof value === "function" ? () => new Date(value()) : () => new Date(value);
  },
  reset() {
    current = realNow;
  },
};
