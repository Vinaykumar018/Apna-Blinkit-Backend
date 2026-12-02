const ApiError = require("./ApiError");

function requireFields(body, fields) {
  for (const field of fields) {
    const value = body?.[field];
    if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
      return new ApiError(400, `${field} is required`);
    }
  }
  return null;
}

function validateEnum(value, allowed, fieldName) {
  if (!allowed.includes(value)) {
    return new ApiError(400, `${fieldName} must be one of: ${allowed.join(", ")}`);
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a UUID string. Ids from URLs or tokens are checked before reaching SQL. */
function isUuid(value) {
  return typeof value === "string" && UUID_RE.test(value);
}

module.exports = { requireFields, validateEnum, isUuid };
