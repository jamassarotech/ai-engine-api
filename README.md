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
- YouTube, Reddit, OpenAI and the shopping aggregator (`tests/fixtures/shopping-lg-c4.json`, a raw SerpApi response) are replaced at the provider boundary by fixtures (`tests/fixtures/`, fakes in `tests/support/fakes/`). In a test, use e.g. `outside.youtube.search.fail()` or `outside.openai.generateAnalysis.calls`.
- To add another outside service (aggregator, feeds): add a fake file, one line in `tests/support/outside-services.js` and one `jest.mock` line in `tests/support/setup-after-env.js`. Existing tests are unaffected.
- The old `npm run test:*` scripts in `tests/` are manual and call live APIs.

### Offer freshness and background refresh

- Every Offer carries `lastCheckedAt` and `isStale` (older than `OFFER_STALE_AFTER_HOURS`, default 24).
- Serving a Product page or a Research Report marks its Products as viewed. Only Products viewed within `OFFER_REFRESH_VIEW_WINDOW_HOURS` (default 168) are refreshed; each refresh appends a price-history point per Offer.
- The refresh runs from an in-process timer every `OFFER_REFRESH_INTERVAL_MINUTES` (default 60, `0` disables; suits a single Railway instance) and on demand with `POST /api/admin/refresh-offers` and `Authorization: Bearer <STATS_API_KEY>` (returns `{considered, refreshed, failed}`), e.g. from a Railway cron service if you scale out.
- `GET /api/products/:slug/price-history` returns `{slug, name, points: [{vendor, price, currency, availability, checkedAt}]}`, oldest first.
- Time is read through `src/utils/clock.js`; tests set it with `clock.setNow(...)` (reset before each test).

## Accounts (magic-link sign-in)

Passwordless. All under `/api/auth`; the session token is opaque and sent as `Authorization: Bearer <sessionToken>` (the frontend is on another origin, so no cookies).

- `POST /api/auth/magic-link` `{ email }` returns 202 and emails a single-use link (`<SITE_URL>/auth/verify?token=...`, expires after `LOGIN_TOKEN_TTL_MINUTES`).
- `POST /api/auth/verify` `{ token, anonymousUserId? }` returns `{ sessionToken, user }`; the browser's anonymous userId (UUID v4) has its search history moved onto the account.
- `GET /api/auth/me` returns `{ user }`; `POST /api/auth/sign-out` ends the session (204).
- An account's history (`GET /api/users/:userId/searches`, where `:userId` is the account id) and searches made as that account need that account's session.
- Env: `SITE_URL`, `EMAIL_PROVIDER` (`resend` or `console`), `RESEND_API_KEY`, `EMAIL_FROM`, `LOGIN_TOKEN_TTL_MINUTES`, `SESSION_TTL_DAYS`. With the `console` provider the link is only written to the log. Tests never send email (faked at `src/providers/email.provider`).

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
- The approved portals are config: `src/config/radar-portals.json` (or the file named by `RADAR_PORTALS_FILE`), each with `name`, `feedUrl`, `category` (slug), optional `domains` and `brand`. Adding a portal needs no code change. The shipped TVs feed URLs are examples to verify.
- Ingestion runs from an in-process timer every `RADAR_INGEST_INTERVAL_MINUTES` (default 60, `0` disables) and on demand with `POST /api/admin/ingest-radar` and the `STATS_API_KEY` bearer credential (returns counts). It is idempotent per source URL. `RADAR_MAX_ITEMS_PER_PORTAL` caps items read per portal per run.
- `GET /api/radar?category=&brand=&limit=` returns `{entries: [...]}` of live entries, newest first (limit default 20, max 100).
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
