const searchService = require('../services/search.service');
const queryRepository = require('../repositories/query.repository');
const { searchRequestSchema } = require('../utils/validators');
const logger = require('../utils/logger');
const { ValidationError } = require('../utils/errors');
const authRepository = require('../repositories/auth.repository');
const { UUID_V4_REGEX } = require('../utils/validators');
const { describeError } = require('../middleware/errorHandler');

/**
 * Ids of accounts are private: acting on one requires that account's session.
 * Anonymous (browser-generated) ids stay open, as before.
 * Returns an HTTP error response body, or null when allowed.
 */
async function checkAccountAccess(req, userId) {
  if (!userId || !(await authRepository.userExists(userId))) return null;
  if (!req.user) return { status: 401, error: 'Unauthorized', message: 'Sign in required' };
  if (req.user.id !== userId) return { status: 403, error: 'Forbidden', message: 'This data belongs to another account' };
  return null;
}

/**
 * Search Controller
 * Handles HTTP requests for search endpoint
 */

/**
 * POST /api/search
 * Execute a search query
 */
async function search(req, res, next) {
  try {
    // Validate request body
    const validation = searchRequestSchema.safeParse(req.body);

    if (!validation.success) {
      const errorMessage = validation.error.issues
        .map(issue => issue.message)
        .join(', ');
      throw new ValidationError(errorMessage);
    }

    const { query } = validation.data;
    const denied = await checkAccountAccess(req, validation.data.userId);
    if (denied) return res.status(denied.status).json({ error: denied.error, message: denied.message });
    // A signed-in shopper's searches always belong to their account.
    const userId = req.user ? req.user.id : validation.data.userId;

    // Execute search
    const result = await searchService.executeSearch(query, { userId });

    // Return success response
    res.status(200).json(result);

  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/search/stream
 * Same request as POST /api/search, answered as Server-Sent Events: one event per agent
 * progress event (named by its `type`), then exactly one final event, `report` (the full
 * Research Report, identical to the non-streaming body) or `error`
 * ({ status, error, code?, period?, message }). Invalid requests and account access
 * problems are refused up front with a plain JSON error, before any stream starts.
 */
async function searchStream(req, res, next) {
  try {
    const validation = searchRequestSchema.safeParse(req.body);
    if (!validation.success) {
      throw new ValidationError(validation.error.issues.map(issue => issue.message).join(', '));
    }
    const { query } = validation.data;
    const denied = await checkAccountAccess(req, validation.data.userId);
    if (denied) return res.status(denied.status).json({ error: denied.error, message: denied.message });
    const userId = req.user ? req.user.id : validation.data.userId;

    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    let open = true;
    res.on('close', () => { open = false; });
    const send = (event, data) => {
      if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const heartbeat = setInterval(() => { if (open) res.write(': keep-alive\n\n'); }, 15000);
    let completed = false;

    try {
      const report = await searchService.executeSearch(query, {
        userId,
        onProgress: (event) => {
          if (event.type === 'completed') completed = true;
          send(event.type, event);
        },
      });
      // A saved report is served without the agent: say so with a single completed event
      if (!completed) {
        send('completed', { type: 'completed', steps: 0, spendUSD: 0, stopReason: 'cached', cached: true });
      }
      send('report', report);
    } catch (error) {
      const { statusCode, errorResponse } = describeError(error);
      send('error', { status: statusCode, ...errorResponse });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/search/:slug
 * Get search result by slug (for SEO-friendly URLs)
 */
async function getBySlug(req, res, next) {
  try {
    const { slug } = req.params;

    const result = await searchService.getSearchBySlug(slug);

    if (!result) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Search result not found',
      });
    }

    res.status(200).json(result);

  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/users/:userId/searches
 * Get user's search history
 */
async function getUserHistory(req, res, next) {
  try {
    const { userId } = req.params;
    if (!UUID_V4_REGEX.test(userId)) {
      throw new ValidationError('userId must be a valid UUID v4');
    }
    const denied = await checkAccountAccess(req, userId);
    if (denied) return res.status(denied.status).json({ error: denied.error, message: denied.message });
    const limit = parseInt(req.query.limit) || 20;
    const offset = parseInt(req.query.offset) || 0;

    // Validate pagination parameters
    if (limit < 1 || limit > 100) {
      throw new ValidationError('Limit must be between 1 and 100');
    }

    if (offset < 0) {
      throw new ValidationError('Offset must be non-negative');
    }

    // Fetch user's search history
    const result = await queryRepository.findByUserId(userId, limit, offset);

    res.status(200).json({
      userId,
      searches: result.queries,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
    });

  } catch (error) {
    next(error);
  }
}

module.exports = {
  search,
  searchStream,
  getBySlug,
  getUserHistory,
};
