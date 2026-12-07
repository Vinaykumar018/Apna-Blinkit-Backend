const { randomUUID } = require("node:crypto");
const logger = require("../utils/logger");

const VALID_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function requestContext(req, res, next) {
  const incoming = typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : "";
  req.requestId = VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader("X-Request-ID", req.requestId);

  const startedAt = process.hrtime.bigint();
  res.on("finish", () => {
    if (process.env.NODE_ENV === "test") return;
    logger.info("request.completed", {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs: Number((process.hrtime.bigint() - startedAt) / 1000000n),
      userId: req.user?.id,
    });
  });

  return next();
}

module.exports = requestContext;
