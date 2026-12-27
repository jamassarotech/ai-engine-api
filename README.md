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
- CORS allows `GET, POST, PUT, DELETE, OPTIONS` (the web app uses `PUT`/`DELETE` on `/api/tracked` and `DELETE` on `/api/saved`) for the allowed origins only.
- Logs never contain request secrets: sign-in tokens, session tokens, anonymous ids, email addresses and `Authorization` values are replaced by `[redacted]` in every log entry (`src/utils/logger.js`).
- `STATS_API_KEY`: the `/api/stats/*` endpoints require `Authorization: Bearer <STATS_API_KEY>` and return `401` otherwise (and for everyone if the variable is unset).

## Running the tests

```bash
npm test
```

One command, no API keys and no local Postgres needed; only a running Docker daemon.

- `npm test` starts a throwaway `postgres:15` container (`ai-engine-api-test-pg`, host port `54329`, override with `TEST_DB_PORT`), applies `src/db/migrations`, runs Jest, and removes the container afterwards. Tables are truncated before every test.
- The suite runs with `TZ=Pacific/Auckland` (override with `TEST_TZ`) so time-zone mistakes fail loudly, and every request of a test file goes to one shared listening server (`tests/support/shared-supertest.js`) without connection reuse: a new throwaway server and port per request could reach another process's server (404 or foreign data) when several runs share a machine.
- Tests live in `tests/api/` and call the Express app over HTTP (supertest) against the real database.
- YouTube, Reddit, OpenAI and the shopping aggregator (`tests/fixtures/shopping-lg-c4.json`, a raw SerpApi response) are replaced at the provider boundary by fixtures (`tests/fixtures/`, fakes in `tests/support/fakes/`). In a test, use e.g. `outside.youtube.search.fail()` or `outside.openai.agentStep.calls`. OpenAI tool calling is scripted: `outside.openai.agentStep.script([toolStep([["search_youtube", {query}]]), finalStep(analysis)])` (builders in `tests/support/agent-steps.js`); without a script the fake plays a default plan (search both sources, look up Offers, answer).
- To add another outside service (aggregator, feeds): add a fake file, one line in `tests/support/outside-services.js` and one `jest.mock` line in `tests/support/setup-after-env.js`. Existing tests are unaffected.
- The old `npm run test:*` scripts in `tests/` are manual and call live APIs.

### Offer freshness and background refresh

- Every Offer carries `lastCheckedAt` and `isStale` (older than `OFFER_STALE_AFTER_HOURS`, default 24).
- Serving a Product page or a Research Report marks its Products as viewed (this decides which Products are refreshed; it is separate from the view counts below). Only Products viewed within `OFFER_REFRESH_VIEW_WINDOW_HOURS` (default 168) are refreshed; each refresh appends a price-history point per Offer.
- The refresh runs from an in-process timer every `OFFER_REFRESH_INTERVAL_MINUTES` (default 60, `0` disables; suits a single Railway instance) and on demand with `POST /api/admin/refresh-offers` and `Authorization: Bearer <STATS_API_KEY>` (returns `{considered, refreshed, failed, budgetExhausted, aiCostUSD, status}`), e.g. from a Railway cron service if you scale out.
- The refresh's AI spend (Offer matching) is written to `search_logs` as `offers:refresh`, so the daily and monthly budgets see it, and matching stops once a budget is used up (`budgetExhausted`; Offers that need the AI stay undecided). Every run is also recorded in `job_runs` (see "Admin area").
- `GET /api/products/:slug` returns the Product with its Offers and:
  - `images: [{url, alt}]` (at most 6) and `specs: [{label, value}]` (at most 12): empty lists when none. Learned from the matched Offers' aggregator data (thumbnail, "Label: value" extensions) and refreshed with the Offers: new data is merged into what is stored (new value wins per label, stored labels and images kept) and an empty result never shrinks it. URLs longer than 2048 characters and spec labels or values longer than 200 are dropped. Migration `160_product_images_specs.sql`.
  - `related: {products, reports, radarEntries}` (empty lists when nothing is related): Products compared with it in a completed Research Report, then the rest of its Category (same Brand first), up to 6; completed Research Reports that recommend it (3); live Radar Entries of its Category that name it (3; cached per Product for `SHORT_CACHE_TTL_MINUTES`).
- `GET /api/products/:slug/price-history` returns `{slug, name, points: [{vendor, price, currency, availability, checkedAt}]}`, oldest first.
- `GET /api/products/:slug/evidence` returns what the Product's completed Research Reports say, read from stored evidence (no AI or outside calls): `{slug, name, researched, verified, hiddenClaims, researchQuery, report: {slug, query, confidence, generatedAt}|null, videos: [{title, channel, url, views, publishedAt}] (top 3 by views), quotes: [{text, author, source, url}] (only quotes found word for word, capitalisation included, in the report's sources), pros, cons: [{point, sources}], warnings: [{warning, severity}]}`. The report used is the newest whose claims were verified (else the newest, with `verified: false`). Pros, cons and warnings are shown only for a verified report that recommends exactly this Product; otherwise they are empty and `hiddenClaims` is `"multiple_products"` or `"unverified"` (videos, quotes and the report link remain). A Product no report covers returns `researched: false` and `researchQuery` (the text to search to research it).
- Time is read through `src/utils/clock.js`; tests set it with `clock.setNow(...)` (reset before each test).

### Most-viewed Products on the Category page

- Each listed Product has `image` (`{url, alt}` or null) and `bestPrice` (`{price, currency, stores, checkedAt}`, counted from stored Offers, or null when there are none).
- `GET /api/categories/:slug` also returns `mostViewed: [{slug, name, brand, productType, views}]`: the Category's Products by views over the last `MOST_VIEWED_WINDOW_DAYS` (default 7, UTC days), at most `MOST_VIEWED_LIMIT` (default 6). Empty when nothing was viewed in the window.
- Only a Product page read (`GET /api/products/:slug`) adds a view to `product_view_counts` (Product, UTC day, count); Research Report renders, refreshes and searches do not. HEAD requests and known bots are not counted, and one client counts once per Product per `VIEW_COUNT_DEDUPE_MINUTES` (default 60, `0` counts every view) using an in-memory table of client address and Product that is never stored or logged. A failure to count never fails the page. The Category's list is cached for `SHORT_CACHE_TTL_MINUTES` (default 10, `0` = off).

### Price tracking and alerts

- Signed-in shoppers (Bearer session) track Products: `PUT /api/tracked/:slug` (idempotent), `DELETE /api/tracked/:slug` (204), `GET /api/tracked` -> `{products: [{slug, name, trackedSince}]}`. Everything is scoped to the signed-in account.
- Tracked Products are refreshed by the background job even when nobody views them.
- When a check lowers a tracked Product's best Offer below the price seen at the previous check, the tracking shopper gets one alert email (through the email provider). The baseline moves in the same statement, so a drop is never alerted twice.
- `GET /api/tracked/activity` -> `{activity: [{product: {slug, name}, vendor, previousPrice, price, change, currency, changedAt}]}`: Vendor price changes since tracking began, newest first, derived from stored price history. No new env vars.

## Accounts (magic-link sign-in)

Passwordless. All under `/api/auth`; the session token is opaque and sent as `Authorization: Bearer <sessionToken>` (the frontend is on another origin, so no cookies).

- `POST /api/auth/magic-link` `{ email, returnTo? }` returns 202 and emails a single-use link (`<SITE_URL>/auth/verify?token=...`, expires after `LOGIN_TOKEN_TTL_MINUTES`).
  - `returnTo` is the page the shopper signed in from. Only a same-site path (starts with a single `/`, no `\`, control characters, `//` or dot segments in the path, no percent-encoded `/`, `\`, `.` or control characters in the path, at most 500 characters, not under `/auth` in any letter case) is accepted, with its query string and fragment; it is added to the link as `&next=<path>` so it works from any tab or browser. Anything else is silently ignored (the link has no `next`). The same rule is mirrored in the web app and both are tested against `tests/fixtures/return-path-cases.json`. `returnTo` and `next` are redacted from logs.
- `POST /api/auth/verify` `{ token, anonymousUserId? }` returns `{ sessionToken, user }`; the browser's anonymous userId (UUID v4) has its search history moved onto the account.
- `GET /api/auth/me` returns `{ user }`; `POST /api/auth/sign-out` ends the session (204).
- An account's history (`GET /api/users/:userId/searches`, where `:userId` is the account id) and searches made as that account need that account's session.
- Env: `SITE_URL`, `EMAIL_PROVIDER` (`resend` or `console`), `RESEND_API_KEY`, `EMAIL_FROM`, `LOGIN_TOKEN_TTL_MINUTES`, `SESSION_TTL_DAYS`. With the `console` provider the link is only written to the log, so it **refuses to run when `NODE_ENV=production`**; in production a missing `RESEND_API_KEY` (or `EMAIL_FROM`) is a clear configuration error and no sign-in email is sent. Tests never send email (faked at `src/providers/email.provider`).
- Rate limit on `POST /api/auth/magic-link` (in memory, per API instance, counts reset on restart): at most `AUTH_LINK_MAX_PER_EMAIL` (default 5) requests per email and `AUTH_LINK_MAX_PER_IP` (default 20) per client IP within `AUTH_LINK_WINDOW_MINUTES` (default 15). Beyond that: `429` with `Retry-After`.
- Known limitation: the `anonymousUserId` sent to `POST /api/auth/verify` is trusted from the client. Whoever knows an anonymous browser's UUID could claim that browser's search history when signing in; it only matters if such a UUID leaks (they are random v4 ids, never shown to other shoppers). Not changed on purpose.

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
- `GET /api/products/:slug` returns `{ slug, name, offers }` plus `brand`, `category`, `productType`, `images`, `specs` and `related` Products (404 if unknown).
- An Offer is `{ vendor, price, currency, availability, url, isAffiliate, lastCheckedAt }`, ordered in stock first, then pre-order, then out of stock, and by price within each group (never by commission), so the first Offer is the best one a shopper can buy. The best price on a Category page Product follows the same order and carries its `availability`. `isAffiliate` is true when the Vendor is listed in `AFFILIATE_VENDORS` (`Vendor:commissionRate,...`). A Product with no Offers has `offers: []`.

## Categories

- `GET /api/categories` returns `[{ slug, name, productTypes: [{slug, name}], brands: [{slug, name}] }]` (TVs, Tech, Video Games).
- `GET /api/categories/:slug?brand=<slug>&type=<slug>` returns the Category plus `products: [{ slug, name, brand, productType, image, bestPrice }]`, filtered by Brand and/or product type (404 if the Category is unknown).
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
- Radar Entries are published automatically from approved Radar Sources' feeds (RSS/Atom only, no scraping), under the ADR 0002 guardrails, enforced in code after the model call: the entry must cite its feed item URL, which must sit on the domain of the Source that served it (not just any approved domain); the verification step must not flag the summary as adding claims (otherwise rejected); and a quote is kept only if it is verbatim in the source item (otherwise dropped).
- The approved Sources are config: `src/config/radar-portals.json` (or the file named by `RADAR_PORTALS_FILE`), each with `name`, `feedUrl` (RSS/Atom), `category` (Category slug), optional `domains` (hosts that may be cited; defaults to the feed host) and optional `brand` (Brand slug). Adding a Source needs no code change. A Source's `brand` is set on its entries; for general Sources the Brand is detected from the entry title, or proposed by the model and accepted only if it is a Brand known to the Category (`category_brands`) **and** the item itself names it.
- Ingestion runs from an in-process timer every `RADAR_INGEST_INTERVAL_MINUTES` (default 60, `0` disables) and on demand with `POST /api/admin/ingest-radar` and the `STATS_API_KEY` bearer credential. It is idempotent per source URL. `RADAR_MAX_ITEMS_PER_PORTAL` caps items read per Source per run. The result is `{sources, failedSources, considered, published, merged, skipped, rejected, failed, budgetExhausted, aiCostUSD, status}`.
- AI spend: every ingestion run writes its spend to `search_logs` as `radar:ingest`, and the daily and monthly budgets are checked before every item; when one is used up the run stops and says so (`budgetExhausted: true`, status `partial`).
- Video Games is the third Category (migration `200_`): product types consoles, handhelds, accessories; Radar Sources The Verge (Games), PlayStation Blog (Brand Sony) and Xbox Wire (Brand Microsoft). Product lines such as PlayStation or Xbox are matched to their Brand from the Product's name.
- Feeds are fetched without following redirects to hosts other than the feed's own host or the Source's approved domains (http/https only).
- `GET /api/radar?category=&brand=&limit=` returns `{entries: [...]}` of live entries, newest first (limit default 20, max 100). Each entry also carries `relatedProducts: [{slug,name}]` and `relatedReports: [{slug,title}]`, matched deterministically at read time: the Product's name (or short model name) is mentioned in the entry title/summary and Category/Brand do not contradict; reports are those recommending the matched Products.
- Each entry also carries `sources: [{portal, url, modelConfirmed}]` (all cited sources; `sourcePortal`/`sourceUrl` stay the first one). Duplicates merge at ingestion: a new item from another Source (on that Source's own domain), in the same Category, published within `RADAR_MERGE_WINDOW_HOURS` (default 72) of an existing entry, whose normalized title tokens overlap at least `RADAR_MERGE_MIN_OVERLAP` (default 0.5, Jaccard) is confirmed by the model (`confirmRadarDuplicate`); if confirmed its source is added to that entry (with `modelConfirmed: true`) instead of publishing a new one (ingest counts gain `merged`).
- Report a problem (ADR 0002 guardrail 4): `POST /api/radar/:id/report` with `{reason}` (no sign-in) hides the entry at once; one report per client (hashed IP) per entry. Admin (stats key): `GET /api/admin/radar/reported` lists hidden reported entries with reasons, `POST /api/admin/radar/:id/restore` puts a checked entry back live.

## Admin area

Everything under `/api/admin` needs `Authorization: Bearer <STATS_API_KEY>`: `POST /refresh-offers`, `POST /ingest-radar`, `GET /radar/reported`, `POST /radar/:id/restore`, and `GET /job-runs?limit=&job=` (default 50, max 200).

`GET /api/admin/job-runs` returns `{runs: [{id, job, status, startedAt, finishedAt, counts, error}]}`, newest first. Every run of the Offer refresh (`offer_refresh`) and Radar ingestion (`radar_ingest`) is recorded in the `job_runs` table (migration `140_`): `status` is `ok`, `partial` (some Products/feeds/items failed, or a budget ran out) or `failed` (everything failed, or the run threw; `error` carries the message). A Radar run's `counts.sourceResults` gives the outcome per Source (`{source, status: "ok", fetched}` or `{source, status: "failed", httpStatus, error}`, with `error` a short error class, never the message or feed URL; or `{source, status: "skipped", reason: "budget"}` when the budget ran out before it); one failing Source does not stop the others. Error text stored in `job_runs` and `search_logs` has URLs removed and is cut to 200 characters. Check it after deploys and when a feed or the aggregator misbehaves.

## Not built yet

Not built, and not in any ticket's acceptance criteria:

- Deal Score on Category page Products (`GET /api/categories/:slug` returns `image` and `bestPrice`, but no score).
- A per-store "Stores checked" view while a search runs: the progress stream reports tool calls and a short summary per Offer lookup, not one event per Vendor.
- Related research on the Research Report (related Products exist on the Product page only).

## Before production

- [x] Radar feeds were verified live on 2026-12-22: Samsung Newsroom, Apple Newsroom, The Verge (TV, Tech and Games), Engadget, PlayStation Blog and Xbox Wire return entries. RTINGS (no public feed found; both feeds returned 404) and Engadget Mobile (403) were removed. Re-verify when you add a Source, and check `GET /api/admin/job-runs` after the first ingestion: each `radar_ingest` run lists `counts.sourceResults`, one entry per Source with `fetched` items or `failed` with the `httpStatus`, so a Source that stops working shows up there.
- [ ] Set `RESEND_API_KEY` and `EMAIL_FROM` (the console email provider refuses to run in production), `STATS_API_KEY`, `ALLOWED_ORIGINS`, `SITE_URL`.
- [ ] Set `AFFILIATE_VENDORS` to the Vendors you actually have affiliate links with.
- [ ] Product images are shown from third-party hosts: when you set a Content-Security-Policy on the frontend host, allow `img-src` for the shopping aggregator's image hosts (or `https:`). There is deliberately no per-host allowlist in the API: the aggregator returns many retailer CDNs, so a list would silently drop real images; the API only keeps http(s) URLs up to 2048 characters.
- [ ] Decide the daily/monthly AI budgets (`DAILY_BUDGET_USD`, `MONTHLY_BUDGET_USD`): Radar ingestion, background Offer refresh and searches all draw from them.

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

### ✅ Phase 2: Database Layer (COMPLETED)
- [x] Query repository
- [x] Result repository
- [x] Source repository
- [x] Log repository

### ✅ Phase 3: External Providers
- [x] YouTube provider
- [x] Reddit provider

### ✅ Phase 4: AI Integration
- [x] OpenAI provider with structured outputs

### ✅ Phase 5: Services Layer
- [x] Normalization service
- [x] Cache service
- [x] Analysis service (the research agent, `agent.service.js`)
- [x] Search service

### ✅ Phase 6: API Layer
- [x] Search controller
- [x] Search routes
- [x] Error handler middleware
- [x] Request logger middleware
- [x] App setup
- [x] Server entry point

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
| `MATCH_CONFIDENCE_THRESHOLD` | Min agent confidence (0-1) to match an Offer that has no model number or GTIN to a Product | No | `0.8` |
| `AGENT_MAX_STEPS` | Max tool-using agent steps per search (the closing write-up is extra) | No | `8` |
| `AGENT_MAX_SPEND_USD` | Max AI spend per search, in USD, checked between steps | No | `0.25` |
| `AGENT_MODEL` | OpenAI model used by the agent loop | No | `gpt-4o` |
| `AGENT_MIN_SOURCES` | Below this many sources the agent is asked to look for more evidence | No | `3` |
| `AUTH_LINK_MAX_PER_EMAIL` | Sign-in link requests allowed per email in the window | No | `5` |
| `AUTH_LINK_MAX_PER_IP` | Sign-in link requests allowed per client IP in the window | No | `20` |
| `AUTH_LINK_WINDOW_MINUTES` | Window of the sign-in link rate limit | No | `15` |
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
