const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { testConnection, closePool } = require('./db/connection');
const productService = require('./services/product.service');
const radarService = require('./services/radar.service');

/**
 * Server Entry Point
 */

let server = null;
let refreshTimer = null;
let radarTimer = null;

/**
 * In-process scheduler for the Offer refresh (single Railway instance). 0 disables it;
 * the same job can be triggered with POST /api/admin/refresh-offers.
 */
function startOfferRefreshTimer() {
  const minutes = config.offerRefreshIntervalMinutes;
  if (!(minutes > 0)) return;
  let running = false;
  refreshTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await productService.refreshViewedProducts();
    } catch (error) {
      logger.error('Scheduled offer refresh failed', { error: error.message });
    } finally {
      running = false;
    }
  }, minutes * 60 * 1000);
  refreshTimer.unref();
  logger.info(`Offer refresh scheduled every ${minutes} minutes`);
}

/**
 * In-process scheduler for Radar ingestion; 0 disables it. The same job can be triggered
 * with POST /api/admin/ingest-radar.
 */
function startRadarIngestTimer() {
  const minutes = config.radarIngestIntervalMinutes;
  if (!(minutes > 0)) return;
  let running = false;
  radarTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await radarService.ingestAll();
    } catch (error) {
      logger.error('Scheduled radar ingestion failed', { error: error.message });
    } finally {
      running = false;
    }
  }, minutes * 60 * 1000);
  radarTimer.unref();
  logger.info(`Radar ingestion scheduled every ${minutes} minutes`);
}

/**
 * Start the server
 */
async function startServer() {
  try {
    // Test database connection
    logger.info('Testing database connection...');
    await testConnection();
    logger.info('Database connection successful');

    // Start Express server
    server = app.listen(config.port, () => {
      logger.info(`Server started`, {
        port: config.port,
        environment: config.nodeEnv,
        nodeVersion: process.version,
      });

      logger.info(`API available at http://localhost:${config.port}`);
      logger.info(`Health check: http://localhost:${config.port}/health`);
    });

    startOfferRefreshTimer();
    startRadarIngestTimer();

    // Handle server errors
    server.on('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        logger.error(`Port ${config.port} is already in use`);
      } else {
        logger.error('Server error', { error: error.message });
      }
      process.exit(1);
    });

  } catch (error) {
    logger.error('Failed to start server', { error: error.message, stack: error.stack });
    process.exit(1);
  }
}

/**
 * Graceful shutdown
 */
async function shutdown(signal) {
  if (refreshTimer) clearInterval(refreshTimer);
  if (radarTimer) clearInterval(radarTimer);
  logger.info(`${signal} received, starting graceful shutdown`);

  if (server) {
    server.close(async () => {
      logger.info('HTTP server closed');

      try {
        await closePool();
        logger.info('Database connections closed');
        process.exit(0);
      } catch (error) {
        logger.error('Error during shutdown', { error: error.message });
        process.exit(1);
      }
    });

    // Force shutdown after 10 seconds
    setTimeout(() => {
      logger.error('Forced shutdown due to timeout');
      process.exit(1);
    }, 10000);
  } else {
    process.exit(0);
  }
}

// Handle shutdown signals
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error: error.message, stack: error.stack });
  shutdown('UNCAUGHT_EXCEPTION');
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', { reason, promise });
  shutdown('UNHANDLED_REJECTION');
});

// Start the server
startServer();
