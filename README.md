# AI Engine API

AI-powered buying research search engine backend.

## 🎉 MVP COMPLETE!

All 6 implementation phases are complete! See [MVP-COMPLETE.md](MVP-COMPLETE.md) for full details.

## 🚀 Project Status

- **Phase 1: Foundation** ✅ COMPLETED
- **Phase 2: Database Layer** ✅ COMPLETED
- **Phase 3: External Providers** ✅ COMPLETED
- **Phase 4: AI Integration** ✅ COMPLETED
- **Phase 5: Services Layer** ✅ COMPLETED
- **Phase 6: API Layer** ✅ COMPLETED

**Ready to deploy with PostgreSQL + API keys!**

## ⚡ Quick Start

```bash
# 1. Setup PostgreSQL (use Docker or local install)
docker run -d --name ai-engine-postgres \
  -e POSTGRES_DB=ai_engine_db \
  -e POSTGRES_USER=node \
  -e POSTGRES_PASSWORD=dev_password \
  -p 5432:5432 \
  postgres:15

# 2. Run migrations
npm run migrate

# 3. Add API keys to .env
# YOUTUBE_API_KEY=your_key
# OPENAI_API_KEY=your_key

# 4. Start server
npm run dev

# 5. Test it!
curl -X POST http://localhost:3000/api/search \
  -H "Content-Type: application/json" \
  -d '{"query": "is lg c4 worth it"}'
```

See [SETUP.md](SETUP.md) for detailed setup instructions.

## 📁 Project Structure

```
ai-engine-api/
├── src/
│   ├── config/          # Configuration and environment variables
│   ├── controllers/     # Request handlers
│   ├── db/              # Database connection and migrations
│   ├── middleware/      # Express middleware
│   ├── providers/       # External API integrations (YouTube, Reddit, OpenAI)
│   ├── repositories/    # Database operations
│   ├── routes/          # API routes
│   ├── services/        # Business logic
│   └── utils/           # Utilities (logger, errors, validators, slug)
├── scripts/             # Migration and utility scripts
├── .env                 # Environment variables (DO NOT COMMIT)
├── .env.example         # Environment variables template
└── package.json
```

## 🔧 Setup Instructions

### 1. Install Dependencies

Dependencies are already installed. If needed:

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Required environment variables:
- `YOUTUBE_API_KEY` - Get from [Google Cloud Console](https://console.cloud.google.com/)
- `OPENAI_API_KEY` - Get from [OpenAI Platform](https://platform.openai.com/)
- `SERPAPI_API_KEY` - (optional) Get from [SerpApi](https://serpapi.com/); Google Shopping source for Product Offers. Without it Products have no Offers.
- `DB_*` - PostgreSQL database credentials

### 3. Set Up PostgreSQL Database

Create the database:

```bash
# Using psql
createdb ai_engine_db

# Or connect to PostgreSQL and run:
# CREATE DATABASE ai_engine_db;
```

### 4. Run Database Migration

Apply the schema:

```bash
npm run migrate
```

This will create all necessary tables:
- `queries` - Search queries
- `query_results` - AI-generated analysis
- `sources` - YouTube/Reddit sources
- `search_logs` - Request logs

### 5. Start Development Server

Once Phase 2+ is complete:

```bash
npm run dev
```

## Access control

- `ALLOWED_ORIGINS` (comma-separated, default `http://localhost:3001`): browser origins allowed to call the API. Add the Vercel site URL here. Requests from other origins get `403`; requests without an `Origin` header (server to server, health checks) are not affected.
- `STATS_API_KEY`: the `/api/stats/*` endpoints require `Authorization: Bearer <STATS_API_KEY>` and return `401` otherwise (and for everyone if the variable is unset).

## Running the tests

```bash
npm test
```

One command, no API keys and no local Postgres needed; only a running Docker daemon.

- `npm test` starts a throwaway `postgres:15` container (`ai-engine-api-test-pg`, host port `54329`, override with `TEST_DB_PORT`), applies `src/db/migrations`, runs Jest, and removes the container afterwards. Tables are truncated before every test.
- Tests live in `tests/api/` and call the Express app over HTTP (supertest) against the real database.
- YouTube, Reddit, OpenAI and the shopping aggregator (`tests/fixtures/shopping-lg-c4.json`, a raw SerpApi response) are replaced at the provider boundary by fixtures (`tests/fixtures/`, fakes in `tests/support/fakes/`). In a test, use e.g. `outside.youtube.search.fail()` or `outside.openai.agentStep.calls`. OpenAI tool calling is scripted: `outside.openai.agentStep.script([toolStep([["search_youtube", {query}]]), finalStep(analysis)])` (builders in `tests/support/agent-steps.js`); without a script the fake plays a default plan (search both sources, look up Offers, answer).
- To add another outside service (aggregator, feeds): add a fake file, one line in `tests/support/outside-services.js` and one `jest.mock` line in `tests/support/setup-after-env.js`. Existing tests are unaffected.
- The old `npm run test:*` scripts in `tests/` are manual and call live APIs.

### Offer freshness and background refresh

- Every Offer carries `lastCheckedAt` and `isStale` (older than `OFFER_STALE_AFTER_HOURS`, default 24).
- Serving a Product page or a Research Report marks its Products as viewed. Only Products viewed within `OFFER_REFRESH_VIEW_WINDOW_HOURS` (default 168) are refreshed; each refresh appends a price-history point per Offer.
- The refresh runs from an in-process timer every `OFFER_REFRESH_INTERVAL_MINUTES` (default 60, `0` disables; suits a single Railway instance) and on demand with `POST /api/admin/refresh-offers` and `Authorization: Bearer <STATS_API_KEY>` (returns `{considered, refreshed, failed}`), e.g. from a Railway cron service if you scale out.
- `GET /api/products/:slug/price-history` returns `{slug, name, points: [{vendor, price, currency, availability, checkedAt}]}`, oldest first.
- Time is read through `src/utils/clock.js`; tests set it with `clock.setNow(...)` (reset before each test).

### Price tracking and alerts

- Signed-in shoppers (Bearer session) track Products: `PUT /api/tracked/:slug` (idempotent), `DELETE /api/tracked/:slug` (204), `GET /api/tracked` -> `{products: [{slug, name, trackedSince}]}`. Everything is scoped to the signed-in account.
- Tracked Products are refreshed by the background job even when nobody views them.
- When a check lowers a tracked Product's best Offer below the price seen at the previous check, the tracking shopper gets one alert email (through the email provider). The baseline moves in the same statement, so a drop is never alerted twice.
- `GET /api/tracked/activity` -> `{activity: [{product: {slug, name}, vendor, previousPrice, price, change, currency, changedAt}]}`: Vendor price changes since tracking began, newest first, derived from stored price history. No new env vars.

## Accounts (magic-link sign-in)

Passwordless. All under `/api/auth`; the session token is opaque and sent as `Authorization: Bearer <sessionToken>` (the frontend is on another origin, so no cookies).

- `POST /api/auth/magic-link` `{ email }` returns 202 and emails a single-use link (`<SITE_URL>/auth/verify?token=...`, expires after `LOGIN_TOKEN_TTL_MINUTES`).
- `POST /api/auth/verify` `{ token, anonymousUserId? }` returns `{ sessionToken, user }`; the browser's anonymous userId (UUID v4) has its search history moved onto the account.
- `GET /api/auth/me` returns `{ user }`; `POST /api/auth/sign-out` ends the session (204).
- An account's history (`GET /api/users/:userId/searches`, where `:userId` is the account id) and searches made as that account need that account's session.
- Env: `SITE_URL`, `EMAIL_PROVIDER` (`resend` or `console`), `RESEND_API_KEY`, `EMAIL_FROM`, `LOGIN_TOKEN_TTL_MINUTES`, `SESSION_TTL_DAYS`. With the `console` provider the link is only written to the log. Tests never send email (faked at `src/providers/email.provider`).

## Agentic search

`POST /api/search` runs a tool-using agent (OpenAI tool calling) per Query: `search_youtube`, `search_reddit`, `resolve_product`, `lookup_offers` (Vendors and Offers), then a verification pass that removes pros, cons and quotes the gathered evidence does not support. Code: `src/services/agent.service.js`.

- Caps per search: `AGENT_MAX_STEPS` tool-using steps and `AGENT_MAX_SPEND_USD`. When one is hit the agent stops gathering, still writes the report from what it has (that closing write-up and the verification are extra), and the report says so in `metadata.agent`.
- All AI spend of a search (agent steps, verification, Product matching) is written to `search_logs.ai_cost`, so the daily and monthly budgets see it. The daily/monthly budgets are checked before the search and again between steps (counting the search's own spend); running out mid-search stops the agent with `stopReason: "budget_exhausted"`.
- `metadata.agent` (also on cached reports): `{ steps, maxSteps, maxSpendUSD, spendUSD, stopReason: "completed"|"step_cap"|"spend_cap"|"budget_exhausted", stoppedEarly, note, budgetPeriod, thinEvidence, failures: [{tool, error}], verification: {status: "checked"|"skipped"|"failed", checked, dropped} }`. A failing tool (YouTube, Reddit, the Offers aggregator, matching, verification) yields a partial report with the failure listed in `failures`. If no source returns anything the search fails with 502.
- Thin evidence (fewer than `AGENT_MIN_SOURCES` sources) sends the agent back to search again once.
- Troubleshooting-type Queries get no Product tools and `products: []`.
- A recent identical Query (24 h) is served from the saved report without running the agent or checking the budget.
- Budget exhausted before a search starts: HTTP 429 `{ "error": "Budget Exceeded", "code": "budget_exceeded", "period": "daily"|"monthly", "message": "..." }`. Clients should key on `code`.
- Progress hook for streaming: `executeSearch(query, { onProgress })` calls `onProgress(event)` with plain objects (`started`, `step`, `tool_call`, `tool_result`, `evidence`, `thin_evidence`, `stopped`, `verification`, `products`, `completed`); shapes are documented at the top of `agent.service.js`. Errors thrown by the hook are ignored. Migration `080_add_agent_metadata.sql` stores `metadata.agent`.
- Streamed progress: `POST /api/search/stream` takes the same body as `POST /api/search` (use `fetch` with a stream reader, not `EventSource`, so the JSON body, `Authorization` and the CORS allowlist work) and answers `text/event-stream`. Every agent progress event is sent as `event: <type>` / `data: <event JSON>`; a saved (cached) Query sends a single `completed` event (`stopReason: "cached"`, `cached: true`). The stream always ends with exactly one final event: `report` (data = the full Research Report, same body as the non-streaming call; a capped or budget-stopped search still ends here, preceded by a `stopped` event and flagged in `metadata.agent.stopReason`) or `error` (data = `{ status, error, message, code?, period? }`; a budget that is used up before the search starts is `code: "budget_exceeded"`, `status: 429`). Invalid bodies and account errors (400/401/403) are plain JSON before any stream starts. A `: keep-alive` comment is sent every 15 s.

## Products and Offers

- `POST /api/search` and `GET /api/search/:slug` return `products: [{ slug, name, summary, score, offers }]`.
- `GET /api/products/:slug` returns `{ slug, name, offers }` (404 if unknown).
- An Offer is `{ vendor, price, currency, availability, url, isAffiliate, lastCheckedAt }`, ordered by price, then availability (never by commission). `isAffiliate` is true when the Vendor is listed in `AFFILIATE_VENDORS` (`Vendor:commissionRate,...`). A Product with no Offers has `offers: []`.

## Categories

- `GET /api/categories` returns `[{ slug, name, productTypes: [{slug, name}], brands: [{slug, name}] }]` (TVs, Tech).
- `GET /api/categories/:slug?brand=<slug>&type=<slug>` returns the Category plus `products: [{ slug, name, brand, productType }]`, filtered by Brand and/or product type (404 if the Category is unknown).
- `GET /api/products/:slug` also returns `brand`, `category` and `productType` (`null` when unclassified).
- Products get these from the research report (the AI returns `brand`, `category`, `productType` per recommendation), falling back to the Query and the Product name. Existing Products stay valid with nulls. Migration `050_` seeds the reference data idempotently.

## Saved Research

Signed-in shoppers only (`Authorization: Bearer <sessionToken>`, else 401). A shopper only ever sees and changes their own saved items.

- `GET /api/saved` returns `{ items: [{ type, slug, title, verdict, confidence, sourceCount, lastUpdated, savedAt }] }`, newest first. `type` is `report` or `product`; `confidence`, `sourceCount`, `verdict` and `lastUpdated` are null for Products.
- `POST /api/saved` `{ type, slug }` saves a Research Report or Product (201, or 200 if already saved; 404 if unknown, 400 if malformed).
- `DELETE /api/saved/:type/:slug` unsaves it (204; 404 if not saved).

## 📋 Available Scripts

- `npm start` - Start production server
- `npm run dev` - Start development server with nodemon
- `npm run migrate` - Run database migrations
- `npm test` - Run the automated API tests (see below)

## 🏗️ Implementation Phases


### Tech Radar
- Radar Entries are published automatically from approved portal feeds (RSS/Atom only, no scraping), under the ADR 0002 guardrails, enforced in code after the model call: the entry must cite its feed item URL on an approved portal domain, the verification step must not flag the summary as adding claims (otherwise rejected), and a quote is kept only if it is verbatim in the source item (otherwise dropped).
- The approved portals are config: `src/config/radar-portals.json` (or the file named by `RADAR_PORTALS_FILE`), each with `name`, `feedUrl`, `category` (slug), optional `domains` and `brand`. Adding a portal needs no code change. The shipped feed URLs (TVs and Tech: Apple Newsroom, The Verge, Engadget, RTINGS) could not be checked live: verify each returns a valid RSS/Atom feed before production. A portal's `brand` is set on its entries; for general portals the Brand is detected from the entry title or proposed by the model, enforced in code so only Brands known to the Category (`category_brands`) are accepted.
- Ingestion runs from an in-process timer every `RADAR_INGEST_INTERVAL_MINUTES` (default 60, `0` disables) and on demand with `POST /api/admin/ingest-radar` and the `STATS_API_KEY` bearer credential (returns counts). It is idempotent per source URL. `RADAR_MAX_ITEMS_PER_PORTAL` caps items read per portal per run.
- `GET /api/radar?category=&brand=&limit=` returns `{entries: [...]}` of live entries, newest first (limit default 20, max 100). Each entry also carries `relatedProducts: [{slug,name}]` and `relatedReports: [{slug,title}]`, matched deterministically at read time: the Product's name (or short model name) is mentioned in the entry title/summary and Category/Brand do not contradict; reports are those recommending the matched Products.
- `GET /api/radar?category=&brand=&limit=` returns `{entries: [...]}` of live entries, newest first (limit default 20, max 100).
- Each entry also carries `sources: [{portal, url}]` (all cited sources; `sourcePortal`/`sourceUrl` stay the first one). Duplicates merge at ingestion: a new item from another portal, in the same Category, published within `RADAR_MERGE_WINDOW_HOURS` (default 72) of an existing entry, whose normalized title tokens overlap at least `RADAR_MERGE_MIN_OVERLAP` (default 0.5, Jaccard) is confirmed by the model (`confirmRadarDuplicate`); if confirmed its source is added to that entry instead of publishing a new one (ingest counts gain `merged`).
- Report a problem (ADR 0002 guardrail 4): `POST /api/radar/:id/report` with `{reason}` (no sign-in) hides the entry at once; one report per client (hashed IP) per entry. Admin (stats key): `GET /api/admin/radar/reported` lists hidden reported entries with reasons, `POST /api/admin/radar/:id/restore` puts a checked entry back live.
### ✅ Phase 1: Foundation (COMPLETED)
- [x] npm dependencies installed
- [x] Folder structure created
- [x] Configuration module (`config/index.js`)
- [x] Database connection pool (`db/connection.js`)
- [x] Migration script (`001_initial_schema.sql`)
- [x] Logger utility with Winston
- [x] Custom error classes
- [x] Validators with Zod
- [x] Slug generator

### 🔄 Phase 2: Database Layer (NEXT)
- [ ] Query repository
- [ ] Result repository
- [ ] Source repository
- [ ] Log repository

### 🔄 Phase 3: External Providers
- [ ] YouTube provider
- [ ] Reddit provider

### 🔄 Phase 4: AI Integration
- [ ] OpenAI provider with structured outputs

### 🔄 Phase 5: Services Layer
- [ ] Normalization service
- [ ] Cache service
- [ ] Analysis service
- [ ] Search service

### 🔄 Phase 6: API Layer
- [ ] Search controller
- [ ] Search routes
- [ ] Error handler middleware
- [ ] Request logger middleware
- [ ] App setup
- [ ] Server entry point

### 🔄 Phase 7: Testing & Refinement
- [ ] Manual testing
- [ ] Error scenario testing
- [ ] Documentation

## 🔑 Environment Variables

| Variable | Description | Required | Default |
|----------|-------------|----------|---------|
| `NODE_ENV` | Environment mode | No | `development` |
| `PORT` | Server port | No | `3000` |
| `DB_HOST` | PostgreSQL host | No | `localhost` |
| `DB_PORT` | PostgreSQL port | No | `5432` |
| `DB_NAME` | Database name | No | `ai_engine_db` |
| `DB_USER` | Database user | No | `postgres` |
| `DB_PASSWORD` | Database password | Yes | - |
| `YOUTUBE_API_KEY` | YouTube Data API key | Yes | - |
| `OPENAI_API_KEY` | OpenAI API key | Yes | - |
| `SERPAPI_API_KEY` | SerpApi key (shopping aggregator for Offers) | No | - |
| `MATCH_CONFIDENCE_THRESHOLD` | Min agent confidence (0-1) to match a listing that has no model number or GTIN to a Product | No | `0.8` |
| `AGENT_MAX_STEPS` | Max tool-using agent steps per search (the closing write-up is extra) | No | `8` |
| `AGENT_MAX_SPEND_USD` | Max AI spend per search, in USD, checked between steps | No | `0.25` |
| `AGENT_MODEL` | OpenAI model used by the agent loop | No | `gpt-4o` |
| `AGENT_MIN_SOURCES` | Below this many sources the agent is asked to look for more evidence | No | `3` |
| `LOG_LEVEL` | Winston log level | No | `info` |
| `REQUEST_TIMEOUT` | Request timeout (ms) | No | `30000` |
| `MAX_SOURCES_PER_QUERY` | Max sources to fetch | No | `20` |

## 📊 Database Schema

### Tables

1. **queries** - Stores search queries
   - `id`, `original_query`, `normalized_query`, `slug`, `query_type`, `status`, `created_at`, `updated_at`

2. **query_results** - AI-generated analysis
   - `id`, `query_id`, `summary`, `pros_json`, `cons_json`, `warnings_json`, `quotes_json`, `confidence`, `ai_model`, `tokens_*`, `ai_cost`, `generated_at`

3. **sources** - External content sources
   - `id`, `query_id`, `source_type`, `title`, `url`, `author`, `published_at`, `text`, `score`, `created_at`

4. **search_logs** - Request analytics
   - `id`, `query`, `normalized_query`, `cached`, `latency_ms`, `tokens_*`, `ai_cost`, `error_message`, `created_at`

## 🎯 API Specification

### POST /api/search

**Request:**
```json
{
  "query": "is lg c4 worth it"
}
```

**Response:**
```json
{
  "query": "is lg c4 worth it",
  "metadata": {
    "sourceCount": 18,
    "lastUpdated": "2026-05-10T12:00:00Z",
    "cached": true,
    "confidence": "high"
  },
  "summary": {
    "title": "LG C4 — Quick Answer",
    "verdict": "Recommended for movies and gaming, but not ideal for bright rooms."
  },
  "pros": [],
  "cons": [],
  "warnings": [],
  "quotes": [],
  "sources": {
    "youtube": [],
    "reddit": []
  }
}
```

## 📝 Tech Stack

- **Runtime:** Node.js 18+
- **Framework:** Express.js 5.x
- **Database:** PostgreSQL 15+
- **Validation:** Zod
- **Logging:** Winston
- **AI:** OpenAI API
- **External APIs:** YouTube Data API v3, Reddit JSON API

## 🚧 Development Constraints

This is an MVP build with the following constraints:
- ✅ Express.js (not NestJS)
- ✅ PostgreSQL (no Redis yet)
- ✅ No queue system yet (no BullMQ)
- ✅ No authentication yet
- ✅ No affiliate logic yet
- ✅ Query-driven (not product-driven)

## 📄 License

ISC
