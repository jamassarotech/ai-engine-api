require("dotenv").config();

const config = {
  // Server
  nodeEnv: process.env.NODE_ENV || "development",
  port: parseInt(process.env.PORT || "3000", 10),

  // Database
  database: {
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432", 10),
    name: process.env.DB_NAME || "ai_engine_db",
    user: process.env.DB_USER || "postgres",
    password: process.env.DB_PASSWORD || "",
    maxConnections: parseInt(process.env.DB_MAX_CONNECTIONS || "20", 10),
    idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT || "30000", 10),
    connectionTimeoutMillis: parseInt(
      process.env.DB_CONNECTION_TIMEOUT || "5000",
      10,
    ),
  },

  // External APIs
  youtubeApiKey: process.env.YOUTUBE_API_KEY || "",
  serpApiKey: process.env.SERPAPI_API_KEY || "",
  openaiApiKey: process.env.OPENAI_API_KEY || "",
  googleSearchApiKey: process.env.GOOGLE_SEARCH_API_KEY || "",
  googleSearchEngineId: process.env.GOOGLE_SEARCH_ENGINE_ID || "",

  // Product matching: the agent's proposed Offer matches below this confidence (0-1) are left out
  matchConfidenceThreshold: parseFloat(process.env.MATCH_CONFIDENCE_THRESHOLD || "0.8"),

  // Agentic search: each search is capped in tool-using steps and in AI spend (USD)
  agentModel: process.env.AGENT_MODEL || "gpt-4o",
  agentMaxSteps: parseInt(process.env.AGENT_MAX_STEPS || "8", 10),
  agentMaxSpendUSD: parseFloat(process.env.AGENT_MAX_SPEND_USD || "0.25"),
  // Below this many sources the agent is asked to look for more evidence
  agentMinSources: parseInt(process.env.AGENT_MIN_SOURCES || "3", 10),

  // Performance settings
  requestTimeout: parseInt(process.env.REQUEST_TIMEOUT || "10000", 10), // Reduced from 30s to 10s
  maxSourcesPerQuery: parseInt(process.env.MAX_SOURCES_PER_QUERY || "20", 10),
  redditBatchSize: parseInt(process.env.REDDIT_BATCH_SIZE || "5", 10), // Parallel request batch size
  redditMaxSubreddits: parseInt(process.env.REDDIT_MAX_SUBREDDITS || "10", 10), // Reduce from 15
  maxYoutubeResults: parseInt(process.env.MAX_YOUTUBE_RESULTS || "8", 10), // Reduced from 10
  maxRedditResults: parseInt(process.env.MAX_REDDIT_RESULTS || "5", 10), // Reduced to 5 posts only (no comments)
  sourceContentMaxLength: parseInt(
    process.env.SOURCE_CONTENT_MAX_LENGTH || "800",
    10,
  ), // Reduced from 1000

  // Cost control settings
  dailyBudgetUSD: parseFloat(process.env.DAILY_BUDGET_USD || "5.00"), // Daily OpenAI budget limit
  monthlyBudgetUSD: parseFloat(process.env.MONTHLY_BUDGET_USD || "100.00"), // Monthly budget limit
  costAlertThreshold: parseFloat(process.env.COST_ALERT_THRESHOLD || "0.80"), // Alert at 80% of budget
  enableCostLimits: process.env.ENABLE_COST_LIMITS !== "false", // Enable by default

  // Access control
  // Comma-separated browser origins allowed to call the API (frontend dev + deployed site)
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "http://localhost:3001")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean),
  // Offer freshness and background refresh (stale after N hours; viewed window; per-run cap; timer interval, 0 = off)
  offerStaleAfterHours: parseFloat(process.env.OFFER_STALE_AFTER_HOURS || "24"),
  offerRefreshViewWindowHours: parseFloat(process.env.OFFER_REFRESH_VIEW_WINDOW_HOURS || "168"),
  offerRefreshMaxProducts: parseInt(process.env.OFFER_REFRESH_MAX_PRODUCTS || "50", 10),
  offerRefreshIntervalMinutes: parseFloat(process.env.OFFER_REFRESH_INTERVAL_MINUTES || "60"),
  // Category page: most-viewed Products over the last N days, at most this many
  mostViewedWindowDays: parseInt(process.env.MOST_VIEWED_WINDOW_DAYS || "7", 10),
  mostViewedLimit: parseInt(process.env.MOST_VIEWED_LIMIT || "6", 10),
  // One counted view per client per Product within this window (0 = count every view); client addresses are held in memory only
  viewCountDedupeMinutes: parseFloat(process.env.VIEW_COUNT_DEDUPE_MINUTES || "60"),
  // Short in-memory cache of per-Product Radar matches and per-Category most-viewed lists (0 = off)
  shortCacheTtlMinutes: parseFloat(process.env.SHORT_CACHE_TTL_MINUTES || "10"),
  // Tech Radar ingestion (ADR 0002): approved Radar Source list file (RADAR_PORTALS_FILE, vocabulary exception), timer interval (0 = off), items read per Source per run
  radarPortalsFile: process.env.RADAR_PORTALS_FILE || require("path").join(__dirname, "radar-portals.json"),
  radarIngestIntervalMinutes: parseFloat(process.env.RADAR_INGEST_INTERVAL_MINUTES || "60"),
  // Radar duplicate merging: items in the same Category within this window are compared by title
  radarMergeWindowHours: parseFloat(process.env.RADAR_MERGE_WINDOW_HOURS || "72"),
  radarMergeMinOverlap: parseFloat(process.env.RADAR_MERGE_MIN_OVERLAP || "0.5"),
  radarMaxItemsPerPortal: parseInt(process.env.RADAR_MAX_ITEMS_PER_PORTAL || "20", 10),
  // Bearer credential required by /api/stats/*; when empty, stats endpoints refuse everyone
  statsApiKey: process.env.STATS_API_KEY || "",

  // Vendors whose links are affiliate links, as "Vendor:commissionRate" pairs (rate optional),
  // e.g. "Best Buy:0.04,Crutchfield". Drives the affiliate disclosure only; never Vendor ranking.
  affiliateVendors: Object.fromEntries(
    (process.env.AFFILIATE_VENDORS || "")
      .split(",")
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const i = pair.lastIndexOf(":");
        return i === -1 ? [pair, null] : [pair.slice(0, i).trim(), parseFloat(pair.slice(i + 1)) || null];
      }),
  ),

  // Accounts (magic-link sign-in)
  // Frontend origin used to build the link in the sign-in email (link: <SITE_URL>/auth/verify?token=...)
  siteUrl: (process.env.SITE_URL || "http://localhost:3001").replace(/\/+$/, ""),
  loginTokenTtlMinutes: parseInt(process.env.LOGIN_TOKEN_TTL_MINUTES || "15", 10),
  sessionTtlDays: parseInt(process.env.SESSION_TTL_DAYS || "30", 10),
  // Sign-in link requests: at most N per email and M per client IP within the window (in memory, one instance)
  authLinkMaxPerEmail: parseInt(process.env.AUTH_LINK_MAX_PER_EMAIL || "5", 10),
  authLinkMaxPerIp: parseInt(process.env.AUTH_LINK_MAX_PER_IP || "20", 10),
  authLinkWindowMinutes: parseFloat(process.env.AUTH_LINK_WINDOW_MINUTES || "15"),
  // Email delivery: "resend" (HTTPS API) or "console" (logs the message, never sends)
  emailProvider: process.env.EMAIL_PROVIDER || (process.env.RESEND_API_KEY ? "resend" : "console"),
  resendApiKey: process.env.RESEND_API_KEY || "",
  emailFrom: process.env.EMAIL_FROM || "",

  // Optional settings
  logLevel: process.env.LOG_LEVEL || "info",
};

// Validation: Check required environment variables
const requiredEnvVars = ["YOUTUBE_API_KEY", "OPENAI_API_KEY"];
const missingEnvVars = requiredEnvVars.filter(
  (varName) => !process.env[varName],
);

if (missingEnvVars.length > 0 && config.nodeEnv === "production") {
  console.error(
    `Missing required environment variables: ${missingEnvVars.join(", ")}`,
  );
  process.exit(1);
}

module.exports = config;
