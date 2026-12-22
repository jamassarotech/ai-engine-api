const axios = require("axios");
const config = require("../config");
const logger = require("../utils/logger");
const { ProviderError } = require("../utils/errors");
const { normalizeShoppingResults } = require("./shopping.normalize");

/**
 * Shopping Aggregator Provider (SerpApi Google Shopping)
 */

/**
 * Search the aggregator for offers matching a product name.
 * @param {string} query - Product name
 * @returns {Promise<Array>} Normalized offers (see shopping.normalize)
 */
async function searchOffers(query) {
  if (!config.serpApiKey) {
    logger.warn("SERPAPI_API_KEY not configured, skipping offers lookup");
    return [];
  }

  try {
    const response = await axios.get("https://serpapi.com/search.json", {
      params: { engine: "google_shopping", q: query, api_key: config.serpApiKey },
      timeout: config.requestTimeout,
    });
    return normalizeShoppingResults(response.data);
  } catch (error) {
    throw new ProviderError("Shopping aggregator request failed", "shopping", error);
  }
}

module.exports = { searchOffers };
