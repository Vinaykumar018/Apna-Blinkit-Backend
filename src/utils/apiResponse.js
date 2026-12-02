/**
 * Send a standardized JSON success response.
 *
 * Shape (docs/03_TECHNICAL_ARCHITECTURE/04_API_DESIGN_AND_CONVENTIONS.md):
 *   { success: true, message, data, meta, error: null }
 * `meta` carries list information such as { total, page, pageSize }.
 */
function sendSuccess(res, { statusCode = 200, message = "Success", data = null, meta = {} } = {}) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
    meta,
    error: null,
  });
}

module.exports = { sendSuccess };
