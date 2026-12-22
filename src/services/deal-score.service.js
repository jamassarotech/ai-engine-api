/**
 * Deal Score: a 0-100 figure for a Product, worked out from stored data only.
 * The formula is documented in docs/deal-score.md; keep the two in step.
 * Returns null whenever any input is missing, so a score is never invented.
 */

const WINDOW_DAYS = 90;
const DAY_MS = 24 * 3600 * 1000;
const WEIGHTS = { price: 50, sentiment: 35, availability: 15 };
const CONFIDENCE_BASE = { high: 80, medium: 60, low: 40 };
const AVAILABILITY_VALUE = { in_stock: 100, preorder: 50, out_of_stock: 0 };
const PRICE_SWING = 5; // 10% below the history average scores 100, 10% above scores 0
const SENTIMENT_SWING = 20;

const clamp = (n) => Math.max(0, Math.min(100, n));

/** Lowest price, ignoring out-of-stock rows unless every row is out of stock. */
function bestPrice(rows) {
  const available = rows.filter((r) => r.availability !== "out_of_stock");
  return Math.min(...(available.length > 0 ? available : rows).map((r) => r.price));
}

function priceComponent(offers, history, now) {
  const since = now.getTime() - WINDOW_DAYS * DAY_MS;
  const byCheck = new Map();
  for (const row of history) {
    const at = new Date(row.checked_at).getTime();
    if (at < since) continue;
    if (!byCheck.has(at)) byCheck.set(at, []);
    byCheck.get(at).push(row);
  }
  // One data point is not a history.
  if (byCheck.size < 2 || offers.length === 0) return null;

  const bests = [...byCheck.values()].map(bestPrice);
  const average = bests.reduce((a, b) => a + b, 0) / bests.length;
  const current = bestPrice(offers);
  const value = clamp(50 + ((average - current) / average) * 100 * PRICE_SWING);
  const percent = Math.round((Math.abs(average - current) / average) * 100);
  const relation = current < average ? `${percent}% below` : current > average ? `${percent}% above` : "equal to";
  return {
    value,
    detail: `Best price ${current.toFixed(2)} is ${relation} the ${average.toFixed(2)} average of ${bests.length} checks in the last ${WINDOW_DAYS} days.`,
  };
}

function sentimentComponent(evidence) {
  if (!evidence) return null;
  const base = CONFIDENCE_BASE[evidence.confidence];
  const pros = (evidence.pros || []).length;
  const cons = (evidence.cons || []).length;
  if (base === undefined || pros + cons === 0) return null;
  const balance = (pros - cons) / (pros + cons);
  return {
    value: clamp(base + SENTIMENT_SWING * balance),
    detail: `Research confidence is ${evidence.confidence}, with ${pros} ${pros === 1 ? "pro" : "pros"} and ${cons} ${cons === 1 ? "con" : "cons"}.`,
  };
}

function availabilityComponent(offers) {
  if (offers.length === 0) return null;
  const rank = ["in_stock", "preorder", "out_of_stock"].find((a) => offers.some((o) => o.availability === a));
  const labels = { in_stock: "in stock", preorder: "available to pre-order", out_of_stock: "out of stock" };
  return { value: AVAILABILITY_VALUE[rank], detail: `The best Offer is ${labels[rank]}.` };
}

/**
 * @param {{offers: Array, history: Array, evidence: ?{confidence, pros, cons}, now: Date}} input
 *   offers: [{price, availability}], history: [{price, availability, checked_at}]
 * @returns {?{value: number, explanation: string, components: Array}} null when an input is missing
 */
function compute({ offers, history, evidence, now }) {
  const parts = {
    price: priceComponent(offers, history, now),
    sentiment: sentimentComponent(evidence),
    availability: availabilityComponent(offers),
  };
  if (Object.values(parts).some((p) => p === null)) return null;

  const labels = { price: "Price history", sentiment: "Review sentiment", availability: "Availability" };
  const total = Object.entries(parts).reduce((sum, [key, p]) => sum + (p.value * WEIGHTS[key]) / 100, 0);
  return {
    value: Math.round(total),
    explanation: `Price against its last ${WINDOW_DAYS} days (50%), review sentiment (35%), availability (15%).`,
    components: Object.entries(parts).map(([key, p]) => ({
      key,
      label: labels[key],
      weight: WEIGHTS[key],
      value: Math.round(p.value),
      detail: p.detail,
    })),
  };
}

module.exports = { compute, WINDOW_DAYS, WEIGHTS };
