/**
 * Spend tracker for one search.
 * Every AI call made on behalf of a search (agent steps, verification, Product matching) is
 * recorded here, so the per-search cap can be enforced and the total written to search_logs,
 * where the daily and monthly budgets read it.
 */
function createSpendTracker() {
  const totals = { tokens_input: 0, tokens_output: 0, ai_cost: 0, calls: 0 };
  const models = new Set();
  return {
    /** @param {{model?: string, tokens_input?: number, tokens_output?: number, ai_cost?: number}} usage */
    add(usage) {
      if (!usage) return;
      totals.tokens_input += usage.tokens_input || 0;
      totals.tokens_output += usage.tokens_output || 0;
      totals.ai_cost += usage.ai_cost || 0;
      totals.calls += 1;
      if (usage.model) models.add(usage.model);
    },
    get cost() { return parseFloat(totals.ai_cost.toFixed(6)); },
    get tokensInput() { return totals.tokens_input; },
    get tokensOutput() { return totals.tokens_output; },
    get calls() { return totals.calls; },
    get models() { return [...models]; },
  };
}

module.exports = { createSpendTracker };
