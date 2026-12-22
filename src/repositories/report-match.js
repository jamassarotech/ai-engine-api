/**
 * The one rule for "this Research Report covers this Product": a completed report whose
 * recommendations name the Product exactly. Used by every query that looks reports up by Product name.
 * Expects the aliases `r` (query_results) and `q` (queries).
 * @param {number} param - position of the Product name parameter ($n)
 */
const reportRecommends = (param) => `q.status = 'completed'
          AND r.recommendations_json @> jsonb_build_array(jsonb_build_object('name', $${param}::text))`;

module.exports = { reportRecommends };
