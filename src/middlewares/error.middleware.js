const env = require("../config/env");
const ApiError = require("../utils/ApiError");
const logger = require("../utils/logger");

const CODES = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "TOO_MANY_REQUESTS",
  500: "INTERNAL_ERROR",
};

function sendError(res, statusCode, message, { code, errors, stack } = {}) {
  const body = {
    success: false,
    message,
    data: null,
    error: { code: code || CODES[statusCode] || "ERROR", message },
  };
  if (errors && errors.length > 0) {
    body.errors = errors;
    body.error.fields = errors;
  }
  if (stack) body.stack = stack;
  return res.status(statusCode).json(body);
}

/**
 * Catch unmatched routes.
 */
function notFoundHandler(req, res) {
  return sendError(res, 404, `Route not found: ${req.method} ${req.path}`);
}

/**
 * Global error handler.
 * - ApiError: expected; its message is shown to the client.
 * - Malformed JSON / oversized body: 400 / 413.
 * - Anything else (database errors, bugs): logged on the server, and the client
 *   only gets a generic message so SQL, table names or stack traces never leak.
 */
// Express recognises error handlers by their four arguments.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return sendError(res, err.statusCode, err.message, { code: err.code, errors: err.errors });
  }

  if (err && err.type === "entity.parse.failed") {
    return sendError(res, 400, "The request body is not valid JSON.");
  }
  if (err && err.type === "entity.too.large") {
    return sendError(res, 413, "The request body is too large.");
  }

  // PostgreSQL constraint errors caused by the request, not by a bug.
  if (err && err.code === "23505") {
    return sendError(res, 409, "A record with these details already exists.");
  }
  if (err && err.code === "23503") {
    return sendError(res, 409, "This record is linked to something that does not exist or is still in use.");
  }

  logger.error("request.failed", {
    requestId: req.requestId,
    method: req.method,
    path: req.path,
    userId: req.user?.id,
    errorName: err?.name,
    errorCode: err?.code,
    errorMessage: env.nodeEnv === "production" ? undefined : err?.message,
  });
  return sendError(res, 500, "Something went wrong. Please try again.", {
    stack: env.nodeEnv === "development" ? err && err.stack : undefined,
  });
}

module.exports = { notFoundHandler, errorHandler };
