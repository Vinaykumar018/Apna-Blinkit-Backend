/**
 * Small request validator (docs: "Validate params, query and body at the API
 * boundary. Reject unknown or invalid values").
 *
 * A schema is an object of field specs:
 *   { name: { type: "string", required: true, max: 100 },
 *     status: { type: "enum", values: ["a", "b"] },
 *     isActive: { type: "boolean" },
 *     vendorId: { type: "uuid", nullable: true },
 *     latitude: { type: "number", min: -90, max: 90 },
 *     opensAt: { type: "time" },              // "HH:MM"
 *     phone: { type: "phone" },               // normalised to +91XXXXXXXXXX
 *     password: { type: "password" },         // 8 to 72 bytes, not trimmed
 *     zoneIds: { type: "array", items: { type: "uuid" }, maxItems: 200, unique: true },
 *     hours: { type: "array", items: { type: "object", fields: {...} } } }
 *
 * The middleware replaces req.body (or sets req.validQuery) with the cleaned
 * value, which only holds known fields.
 */
const ApiError = require("./ApiError");
const { isUuid } = require("./validation");
const { normalizePhone } = require("./phone");

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function checkValue(spec, raw, field) {
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) {
    if (spec.nullable) return { value: null };
    return { error: `${field} is required` };
  }

  switch (spec.type) {
    case "string": {
      if (typeof raw !== "string") return { error: `${field} must be text` };
      let value = spec.trim === false ? raw : raw.trim();
      // Normalise case first, so e.g. a lowercase GSTIN is checked as uppercase.
      if (spec.lowercase) value = value.toLowerCase();
      if (spec.uppercase) value = value.toUpperCase();
      if (spec.min && value.length < spec.min) return { error: `${field} must be at least ${spec.min} characters` };
      if (value.length > (spec.max || 255)) return { error: `${field} must be at most ${spec.max || 255} characters` };
      if (spec.pattern && !spec.pattern.test(value)) return { error: spec.patternMessage || `${field} is not valid` };
      return { value };
    }
    case "enum":
      if (!spec.values.includes(raw)) return { error: `${field} must be one of: ${spec.values.join(", ")}` };
      return { value: raw };
    case "boolean":
      if (typeof raw !== "boolean") return { error: `${field} must be true or false` };
      return { value: raw };
    case "uuid":
      if (!isUuid(raw)) return { error: `${field} must be a valid id` };
      return { value: raw.toLowerCase() };
    case "number":
      if (typeof raw !== "number" || !Number.isFinite(raw)) return { error: `${field} must be a number` };
      if (spec.integer && !Number.isInteger(raw)) return { error: `${field} must be a whole number` };
      if (spec.min !== undefined && raw < spec.min) return { error: `${field} must be at least ${spec.min}` };
      if (spec.max !== undefined && raw > spec.max) return { error: `${field} must be at most ${spec.max}` };
      return { value: raw };
    case "phone": {
      const value = normalizePhone(raw);
      if (!value) return { error: `${field} must be a valid 10-digit Indian mobile number` };
      return { value };
    }
    case "password":
      // bcrypt only uses the first 72 bytes, so longer passwords are refused.
      if (typeof raw !== "string") return { error: `${field} must be text` };
      if (raw.length < 8) return { error: `${field} must be at least 8 characters` };
      if (Buffer.byteLength(raw) > 72) return { error: `${field} is too long` };
      return { value: raw };
    case "time":
      if (typeof raw !== "string" || !TIME_RE.test(raw)) return { error: `${field} must be a time like 09:30` };
      return { value: raw };
    case "array": {
      if (!Array.isArray(raw)) return { error: `${field} must be a list` };
      if (raw.length > (spec.maxItems || 100)) return { error: `${field} can have at most ${spec.maxItems || 100} items` };
      const value = [];
      for (const [index, item] of raw.entries()) {
        const result = checkValue(spec.items, item, `${field}[${index}]`);
        if (result.error) return result;
        value.push(result.value);
      }
      if (spec.unique && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) {
        return { error: `${field} has duplicates` };
      }
      return { value };
    }
    case "object": {
      if (typeof raw !== "object" || Array.isArray(raw)) return { error: `${field} must be an object` };
      const { value, errors } = validateObject(spec.fields, raw, { prefix: `${field}.` });
      if (errors.length) return { error: errors[0].message };
      return { value };
    }
    default:
      throw new Error(`Unknown schema type: ${spec.type}`);
  }
}

/** Validate a plain object. Returns { value, errors: [{ field, message }] }. */
function validateObject(fields, input, { partial = false, prefix = "" } = {}) {
  const value = {};
  const errors = [];

  for (const key of Object.keys(input)) {
    if (!Object.prototype.hasOwnProperty.call(fields, key)) {
      errors.push({ field: prefix + key, message: `${prefix + key} is not an allowed field` });
    }
  }

  for (const [key, spec] of Object.entries(fields)) {
    const field = prefix + key;
    if (input[key] === undefined) {
      if (!partial && spec.default !== undefined) value[key] = spec.default;
      else if (!partial && spec.required) errors.push({ field, message: `${field} is required` });
      continue;
    }
    const result = checkValue(spec, input[key], field);
    if (result.error) errors.push({ field, message: result.error });
    else value[key] = result.value;
  }

  return { value, errors };
}

function validationError(errors) {
  return new ApiError(400, errors[0].message, errors, "VALIDATION_ERROR");
}

/** Validate req.body. With { partial: true } every field is optional (PATCH). */
function body(fields, { partial = false } = {}) {
  const middleware = (req, res, next) => {
    const input = req.body;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return next(validationError([{ field: null, message: "Request body must be a JSON object" }]));
    }
    const { value, errors } = validateObject(fields, input, { partial });
    if (!errors.length && partial && Object.keys(value).length === 0) {
      errors.push({ field: null, message: "Provide at least one field to change" });
    }
    if (errors.length) return next(validationError(errors));
    req.body = value;
    return next();
  };
  // Read by src/docs/openapi.js to describe the request.
  middleware.openapi = { body: { fields, partial } };
  return middleware;
}

/** Validate the query string; numbers and booleans arrive as text and are converted. */
function query(fields) {
  const middleware = (req, res, next) => {
    const input = {};
    for (const [key, raw] of Object.entries(req.query || {})) {
      const spec = fields[key];
      if (Array.isArray(raw)) {
        input[key] = raw; // rejected below as "must be ..."
      } else if (spec && spec.type === "number" && raw !== "") {
        input[key] = Number(raw);
      } else if (spec && spec.type === "boolean" && (raw === "true" || raw === "false")) {
        input[key] = raw === "true";
      } else {
        input[key] = raw;
      }
    }
    const { value, errors } = validateObject(fields, input);
    if (errors.length) return next(validationError(errors));
    req.validQuery = value;
    return next();
  };
  middleware.openapi = { query: fields };
  return middleware;
}

/** Route ids must be UUIDs; anything else cannot exist, so it is a 404. */
function idParam(...names) {
  const middleware = (req, res, next) => {
    for (const name of names) {
      if (!isUuid(req.params[name])) return next(new ApiError(404, "Record not found"));
    }
    return next();
  };
  middleware.openapi = { uuidParams: names };
  return middleware;
}

/** Shared pagination fields for list endpoints (bounded page size). */
const pagination = {
  page: { type: "number", integer: true, min: 1, max: 100000, default: 1 },
  pageSize: { type: "number", integer: true, min: 1, max: 100, default: 20 },
};

module.exports = { body, query, idParam, pagination, validateObject };
