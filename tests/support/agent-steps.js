const completion = require("../fixtures/openai-lg-c4.json");

/**
 * Builders for scripted OpenAI tool-calling steps (see fakes/openai.js, `agentStep.script`).
 */
let callCounter = 0;
const toolCall = (name, args) => ({
  id: `call_${++callCounter}`,
  type: "function",
  function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
});

/** A step in which the model requests tools: toolStep([["search_youtube", {query}], ...], {cost}) */
const toolStep = (calls, { cost = 0.001 } = {}) => ({
  message: { role: "assistant", content: null, tool_calls: calls.map(([name, args]) => toolCall(name, args)) },
  usage: { model: "gpt-4o-fixture", tokens_input: 500, tokens_output: 50, ai_cost: cost },
});

// The schema requires brand/category/productType on every recommendation (null when unknown).
const withClassification = (analysis) => ({
  ...analysis,
  recommendations: (analysis.recommendations || []).map((r) => ({ brand: null, category: null, productType: null, ...r })),
});

/** A step in which the model answers with the final report (default: the LG C4 fixture). */
const finalStep = (analysis = completion.analysis, { cost = completion.metadata.ai_cost } = {}) => ({
  message: { role: "assistant", content: typeof analysis === "string" ? analysis : JSON.stringify(withClassification(analysis)) },
  usage: { model: "gpt-4o-fixture", tokens_input: completion.metadata.tokens_input, tokens_output: completion.metadata.tokens_output, ai_cost: cost },
});


module.exports = { toolStep, finalStep };
