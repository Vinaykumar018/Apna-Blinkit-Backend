/**
 * Builds the OpenAPI 3.1 description of the API from the running Express app:
 *   - every route and its full mounted path come from the router itself,
 *   - request bodies, query strings and ids come from the src/utils/schema.js
 *     validators attached to each route (the same rules the server enforces),
 *   - sign-in and roles come from the auth middleware,
 *   - each endpoint's human description comes from docs/API.md.
 * So the spec cannot list a field the server rejects, or miss a route it serves.
 * `npm run openapi` writes docs/openapi.json; a test fails if that file is stale.
 */
const fs = require("node:fs");
const path = require("node:path");
const { version } = require("../../package.json");

const API_DOC = path.join(__dirname, "../../docs/API.md");
const METHODS = ["get", "post", "put", "patch", "delete"];
const AUDIENCES = { auth: "Auth", admin: "Admin", customer: "Customer", vendor: "Vendor", delivery: "Rider" };

// ---------------------------------------------------------------- routes

function joinPath(prefix, part) {
  const joined = `${prefix}/${part}`.replace(/\/+/g, "/");
  return joined.length > 1 ? joined.replace(/\/$/, "") : joined;
}

function applies(mountPath, target) {
  return mountPath === "/" || target === mountPath || target.startsWith(`${mountPath}/`);
}

/** Every route as { method, path, metas } with the openapi metadata of every middleware it passes. */
function collectRoutes(stack, prefix = "/", inherited = [], out = []) {
  const scoped = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const fullPath = joinPath(prefix, layer.route.path);
      const metas = [
        ...scoped.filter((s) => applies(s.path, fullPath)).map((s) => s.meta),
        ...layer.route.stack.map((l) => l.handle.openapi).filter(Boolean),
      ];
      for (const method of Object.keys(layer.route.methods)) {
        if (METHODS.includes(method)) out.push({ method, path: fullPath, metas });
      }
    } else if (Array.isArray(layer.handle?.stack)) {
      const mount = joinPath(prefix, layer.rawPath || "/");
      collectRoutes(layer.handle.stack, mount, scoped.filter((s) => applies(s.path, mount)), out);
    } else if (layer.handle?.openapi) {
      scoped.push({ path: joinPath(prefix, layer.rawPath || "/"), meta: layer.handle.openapi });
    }
  }
  return out;
}

// ---------------------------------------------------------------- schemas

function fieldSchema(spec) {
  let schema;
  switch (spec.type) {
    case "string":
      schema = { type: "string", maxLength: spec.max || 255 };
      if (spec.min) schema.minLength = spec.min;
      if (spec.pattern) schema.pattern = spec.pattern.source;
      break;
    case "enum":
      schema = { type: "string", enum: spec.values };
      break;
    case "boolean":
      schema = { type: "boolean" };
      break;
    case "uuid":
      schema = { type: "string", format: "uuid" };
      break;
    case "number":
      schema = { type: spec.integer ? "integer" : "number" };
      if (spec.min !== undefined) schema.minimum = spec.min;
      if (spec.max !== undefined) schema.maximum = spec.max;
      break;
    case "phone":
      schema = {
        type: "string",
        description: "Indian mobile number in any common format; stored and returned as +91XXXXXXXXXX.",
        examples: ["9876543210"],
      };
      break;
    case "password":
      schema = { type: "string", format: "password", minLength: 8, description: "At most 72 bytes." };
      break;
    case "time":
      schema = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$", examples: ["09:30"] };
      break;
    case "array":
      schema = { type: "array", items: fieldSchema(spec.items), maxItems: spec.maxItems || 100 };
      if (spec.unique) schema.uniqueItems = true;
      break;
    case "object":
      schema = objectSchema(spec.fields);
      break;
    default:
      throw new Error(`No OpenAPI mapping for schema type "${spec.type}"`);
  }
  if (spec.default !== undefined) schema.default = spec.default;
  return spec.nullable ? { anyOf: [schema, { type: "null" }] } : schema;
}

/** Unknown fields are rejected by the server, so additionalProperties is false. */
function objectSchema(fields, { partial = false } = {}) {
  const schema = { type: "object", additionalProperties: false, properties: {} };
  const required = [];
  for (const [name, spec] of Object.entries(fields)) {
    schema.properties[name] = fieldSchema(spec);
    if (spec.required && !partial) required.push(name);
  }
  if (required.length) schema.required = required;
  if (partial) schema.minProperties = 1;
  return schema;
}

// ---------------------------------------------------------------- descriptions

/** "/admin/orders/:id" and "/api/v1/admin/orders/{orderId}" both become "/api/v1/admin/orders/{}". */
function matchKey(method, routePath) {
  const bare = routePath.split("?")[0];
  // Paths in docs/API.md are relative to /api/v1 unless they are server-level ("/", "/health").
  const absolute = bare === "/" || /^\/(api|health)(\/|$)/.test(bare);
  const full = (absolute ? bare : `/api/v1${bare}`).replace(/:\w+|\{\w+\}/g, "{}").replace(/(.)\/$/, "$1");
  return `${method.toUpperCase()} ${full}`;
}

/** Table rows of docs/API.md: | METHOD | `path` | [access |] notes | */
function readDescriptions(file = API_DOC) {
  const descriptions = new Map();
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const cells = line
      .split(/(?<!\\)\|/)
      .slice(1, -1)
      .map((cell) => cell.trim().replace(/\\\|/g, "|"));
    if (cells.length < 3 || !METHODS.includes(cells[0].toLowerCase())) continue;
    const pathMatch = cells[1].match(/`([^`]+)`/);
    if (!pathMatch) continue;
    const text = cells.length > 3 ? `Access: ${cells[2]}. ${cells.slice(3).join(" ")}` : cells[2];
    descriptions.set(matchKey(cells[0], pathMatch[1]), text);
  }
  return descriptions;
}

// ---------------------------------------------------------------- operations

function toOpenApiPath(routePath) {
  return routePath.replace(/:(\w+)/g, "{$1}");
}

function operationId(method, routePath) {
  const words = routePath
    .split("/")
    .filter((part) => part && part !== "api" && part !== "v1")
    .map((part) => (part.startsWith(":") ? `by-${part.slice(1)}` : part))
    .join("-")
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1));
  return method + words.join("");
}

function tagFor(routePath) {
  const [, first, second, third] = routePath.split("/");
  if (first !== "api") return "System";
  return AUDIENCES[third] || (second === "v1" ? "Public" : "System");
}

function buildOperation({ method, path: routePath, metas }, descriptions) {
  const merged = { auth: false, roles: null, uuidParams: [], query: null, body: null, binaryBody: null };
  for (const meta of metas) {
    if (meta.auth) merged.auth = true;
    if (meta.roles) merged.roles = meta.roles;
    if (meta.uuidParams) merged.uuidParams.push(...meta.uuidParams);
    if (meta.query) merged.query = meta.query;
    if (meta.body) merged.body = meta.body;
    if (meta.binaryBody) merged.binaryBody = meta.binaryBody;
  }

  const parameters = [...routePath.matchAll(/:(\w+)/g)].map(([, name]) => ({
    name,
    in: "path",
    required: true,
    schema: merged.uuidParams.includes(name) ? { type: "string", format: "uuid" } : { type: "string" },
  }));
  for (const [name, spec] of Object.entries(merged.query || {})) {
    parameters.push({ name, in: "query", required: Boolean(spec.required), schema: fieldSchema(spec) });
  }

  const description = descriptions.get(matchKey(method, routePath));
  const operation = {
    operationId: operationId(method, routePath),
    tags: [tagFor(routePath)],
    summary: `${method.toUpperCase()} ${routePath}`,
  };
  const notes = [description, merged.roles && `Roles: ${merged.roles.join(", ")}.`].filter(Boolean);
  if (notes.length) operation.description = notes.join("\n\n");
  if (merged.roles) operation["x-roles"] = merged.roles;
  if (merged.auth) operation.security = [{ bearerAuth: [] }];
  if (parameters.length) operation.parameters = parameters;
  if (merged.body) {
    operation.requestBody = {
      required: true,
      content: { "application/json": { schema: objectSchema(merged.body.fields, merged.body) } },
    };
  }
  if (merged.binaryBody) {
    // The picture itself is the body (not JSON or a form), sent with its own Content-Type.
    const { types } = merged.binaryBody;
    operation.requestBody = {
      required: true,
      description:
        "The image file as the raw body, at most IMAGE_MAX_BYTES (default 5 MB). The type is checked from the file's content.",
      content: Object.fromEntries(types.map((type) => [type, { schema: { type: "string", contentMediaType: type } }])),
    };
  }
  operation.responses = {
    "2XX": { $ref: "#/components/responses/Success" },
    default: { $ref: "#/components/responses/Error" },
  };
  return { operation, documented: Boolean(description) };
}

const COMPONENTS = {
  securitySchemes: {
    bearerAuth: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "JWT",
      description: "15-minute access token from sign-in; renew it with POST /api/v1/auth/refresh.",
    },
  },
  schemas: {
    Meta: {
      type: "object",
      description: "List endpoints fill page, pageSize, total and totalPages.",
      properties: {
        page: { type: "integer" },
        pageSize: { type: "integer" },
        total: { type: "integer" },
        totalPages: { type: "integer" },
      },
    },
    SuccessEnvelope: {
      type: "object",
      required: ["success", "message", "data", "meta", "error"],
      properties: {
        success: { const: true },
        message: { type: "string" },
        data: { description: "The record, list or result; see the operation description and docs/API.md." },
        meta: { $ref: "#/components/schemas/Meta" },
        error: { type: "null" },
      },
    },
    ErrorEnvelope: {
      type: "object",
      required: ["success", "message", "data", "error"],
      properties: {
        success: { const: false },
        message: { type: "string" },
        data: { type: "null" },
        error: {
          type: "object",
          required: ["code", "message"],
          properties: {
            code: {
              type: "string",
              description: "Stable machine-readable code, e.g. VALIDATION_ERROR, NOT_FOUND, INSUFFICIENT_STOCK.",
            },
            message: { type: "string" },
            fields: {
              type: "array",
              items: {
                type: "object",
                properties: { field: { type: ["string", "null"] }, message: { type: "string" } },
              },
            },
          },
        },
      },
    },
  },
  responses: {
    Success: {
      description: "Success. Every response carries an X-Request-ID header.",
      content: { "application/json": { schema: { $ref: "#/components/schemas/SuccessEnvelope" } } },
    },
    Error: {
      description: "400 validation, 401 not signed in, 403 wrong role, 404 not found, 409 conflict, 429 rate limited.",
      content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
    },
  },
};

/** Returns { spec, undocumented: ["GET /api/v1/..."] } for the given Express app. */
function buildOpenApi(app, { descriptions = readDescriptions() } = {}) {
  const paths = {};
  const undocumented = [];
  const seenIds = new Set();
  const routes = collectRoutes(app.router.stack).sort((a, b) =>
    a.path === b.path ? METHODS.indexOf(a.method) - METHODS.indexOf(b.method) : a.path.localeCompare(b.path)
  );
  for (const route of routes) {
    const { operation, documented } = buildOperation(route, descriptions);
    if (seenIds.has(operation.operationId)) throw new Error(`Duplicate operationId ${operation.operationId}`);
    seenIds.add(operation.operationId);
    if (!documented) undocumented.push(`${route.method.toUpperCase()} ${route.path}`);
    const key = toOpenApiPath(route.path);
    paths[key] = { ...paths[key], [route.method]: operation };
  }
  return {
    spec: {
      openapi: "3.1.0",
      info: {
        title: "Apna Blinkit API",
        version,
        description:
          "Generated from the server's own routes and validators (src/docs/openapi.js). " +
          "Request schemas are exact; response `data` shapes are described in docs/API.md.",
      },
      servers: [{ url: "http://localhost:5000", description: "Local development" }],
      tags: ["Auth", "Public", "Customer", "Vendor", "Rider", "Admin", "System"].map((name) => ({ name })),
      paths,
      components: COMPONENTS,
    },
    undocumented,
  };
}

module.exports = { buildOpenApi, collectRoutes, readDescriptions, matchKey };
