/**
 * An expected, client-safe error. `message` is shown to users, so keep it
 * plain and free of internal details. `code` is a stable machine-readable value;
 * when omitted it is derived from the status.
 */
class ApiError extends Error {
  constructor(statusCode, message, errors = [], code = null) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
    this.code = code;
  }
}

module.exports = ApiError;
