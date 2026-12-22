const express = require("express");
const config = require("./config");
const logger = require("./utils/logger");
const requestLogger = require("./middleware/requestLogger");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");
const requireStatsKey = require("./middleware/statsAuth");
const corsMiddleware = require("./middleware/cors");
const searchRoutes = require("./routes/search.routes");
const countsRoutes = require("./routes/counts.routes");
const statsRoutes = require("./routes/stats.routes");
const { loadSession } = require("./middleware/sessionAuth");
const authRoutes = require("./routes/auth.routes");
const productRoutes = require("./routes/product.routes");
const savedRoutes = require("./routes/saved.routes");
const categoryRoutes = require("./routes/category.routes");
const trackingRoutes = require("./routes/tracking.routes");
const radarRoutes = require("./routes/radar.routes");
const radarController = require("./controllers/radar.controller");
const productController = require("./controllers/product.controller");

/**
 * Express App Setup
 */

// Create Express app
const app = express();

// Trust proxy (if behind reverse proxy)
app.set("trust proxy", 1);

// Body parser middleware
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// Request logging
app.use(requestLogger);

// CORS: only configured origins may call the API from a browser
app.use(corsMiddleware);

// Health check endpoint
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: config.nodeEnv,
  });
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api", loadSession, searchRoutes);
app.use("/api", productRoutes);
app.use("/api/saved", savedRoutes);
app.use("/api", categoryRoutes);
app.use("/api", trackingRoutes);
app.use("/api", countsRoutes);
app.use("/api", radarRoutes);
app.use("/api/stats", requireStatsKey, statsRoutes);
app.post("/api/admin/refresh-offers", requireStatsKey, productController.refreshOffers);
app.post("/api/admin/ingest-radar", requireStatsKey, radarController.ingest);
app.get("/api/admin/radar/reported", requireStatsKey, radarController.reported);
app.post("/api/admin/radar/:id/restore", requireStatsKey, radarController.restore);

// Root endpoint
app.get("/", (req, res) => {
  res.status(200).json({
    name: "AI Engine API",
    version: "1.0.0",
    description: "AI-powered buying research search engine",
    endpoints: {
      health: "GET /health",
      search: "POST /api/search",
      searchStream: "POST /api/search/stream",
      searchBySlug: "GET /api/search/:slug",
      auth: {
        requestLink: "POST /api/auth/magic-link",
        verify: "POST /api/auth/verify",
        me: "GET /api/auth/me",
        signOut: "POST /api/auth/sign-out",
      },
      productBySlug: "GET /api/products/:slug",
      tracking: "GET /api/tracked, PUT|DELETE /api/tracked/:slug, GET /api/tracked/activity",
      saved: {
        list: "GET /api/saved",
        save: "POST /api/saved",
        unsave: "DELETE /api/saved/:type/:slug",
      },
      categories: "GET /api/categories",
      categoryBySlug: "GET /api/categories/:slug",
      counts: "GET /api/counts",
      priceHistory: "GET /api/products/:slug/price-history",
      refreshOffers: "POST /api/admin/refresh-offers",
      radar: "GET /api/radar",
      reportRadarEntry: "POST /api/radar/:id/report",
      ingestRadar: "POST /api/admin/ingest-radar",
      reportedRadar: "GET /api/admin/radar/reported, POST /api/admin/radar/:id/restore",
      stats: {
        cost: "GET /api/stats/cost",
        budget: "GET /api/stats/budget",
        logs: "GET /api/stats/logs",
        topQueries: "GET /api/stats/queries",
        errors: "GET /api/stats/errors",
        uncertainMatches: "GET /api/stats/uncertain-matches",
      },
    },
  });
});

// 404 handler (must be after all routes)
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

module.exports = app;
