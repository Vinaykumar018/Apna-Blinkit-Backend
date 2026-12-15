const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { STATUS_CODES } = require("node:http");
const { paths } = require("../docs/openapi.json");
const buildFolders = require("./postman-examples");

const api = "/api/v1";
const covered = new Set();
const variables = {
  baseUrl: "http://localhost:5000",
  adminEmail: "",
  adminPassword: "",
  demoPassword: "",
  authApp: "customer",
  customerEmail: "demo.customer@example.test",
  vendorEmail: "demo.general@vendors.example.test",
  riderEmail: "demo.rider@example.test",
};
const privateVariables = new Set(["demoPassword", "adminPassword"]);
const roles = { customer: "customer", vendor: "vendor", rider: "delivery_partner", admin: "super_admin" };
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const folder = (name, item, description) => ({ name, description, item });
const failure = (status, code, message, fields) => ({
  status, code, message,
  data: { success: false, message, data: null, error: { code, message, ...(fields && { fields }) },
    ...(fields && { errors: fields }) },
});
const conflict = (message, code = "CONFLICT") => failure(409, code, message);
const missing = (message) => failure(404, "NOT_FOUND", message);
const invalid = (field, message) => failure(400, "VALIDATION_ERROR", message, [{ field, message }]);
const unauthorized = failure(401, "UNAUTHORIZED", "Authorization token is required");
const forbidden = failure(403, "FORBIDDEN", "Access denied: insufficient permissions");
const otpDisabled = failure(503, "OTP_DISABLED", "Codes by SMS are not available yet. Please use your password.");
const paged = { page: 1, pageSize: 20, total: 1, totalPages: 1 };

function queryExample(name, schema) {
  if (schema.format === "uuid") return `{{${name}}}`;
  if (name === "q" || name === "search") return "atta";
  return String(schema.default ?? schema.enum?.[0] ??
    ({ page: 1, pageSize: 20 }[name] ?? (schema.type === "boolean" ? true : schema.minimum ?? "example")));
}

function reference(value) {
  for (const [, name] of String(value).matchAll(/{{([A-Za-z][\w]*)}}/g)) {
    variables[name] ??= "";
    if (/(?:Token|Password|Otp|Code)$/.test(name)) privateVariables.add(name);
  }
}

function request(name, signature, options) {
  const { role, ids = {}, body, query: selected = {}, message, data = null, status = 200,
    meta, errors = [], also = [], notes, capture = {}, clear = [] } = options;
  const [method, route] = signature.split(" ");
  const path = ["/", "/health", "/health/db"].includes(route) ? route : api + route;
  const operation = paths[path]?.[method.toLowerCase()];
  assert.ok(operation, signature);
  covered.add(`${method} ${path}`);
  assert.equal(Boolean(role), Boolean(operation.security?.length), `${signature} authentication`);
  if (operation["x-roles"]) {
    if (role === "selected") {
      assert.ok(operation["x-roles"].every((allowed) =>
        [roles.customer, roles.vendor, roles.rider].includes(allowed)), signature);
    } else {
      assert.deepEqual(operation["x-roles"], [roles[role]], signature);
    }
  }

  const params = operation.parameters ?? [];
  const urlPath = path.replace(/{(\w+)}/g, (_, key) => {
    assert.ok(ids[key], `${signature} needs a variable for ${key}`);
    return `{{${ids[key]}}}`;
  });
  const query = params.filter((param) => param.in === "query").map(({ name: key, schema, required, description }) => ({
    key, value: String(selected[key] ?? queryExample(key, schema)),
    disabled: !required && !(key in selected),
    description: description ?? (schema.enum ? `Allowed values are ${schema.enum.join(", ")}.` : undefined),
  }));
  for (const key of Object.keys(selected)) assert.ok(query.some((param) => param.key === key), `${signature} query ${key}`);
  const enabledQuery = query.filter((param) => !param.disabled).map(({ key, value }) => `${key}=${value}`).join("&");
  const raw = `{{baseUrl}}${urlPath === "/" ? "/" : urlPath}${enabledQuery ? `?${enabledQuery}` : ""}`;
  const schema = operation.requestBody?.content["application/json"]?.schema;
  assert.equal(Boolean(schema), Boolean(body), `${signature} body`);
  if (schema) {
    for (const key of schema.required ?? []) assert.ok(key in body, `${signature} missing ${key}`);
    for (const [key, value] of Object.entries(body)) {
      const field = schema.properties[key];
      assert.ok(field, `${signature} unexpected ${key}`);
      if (typeof value !== "string" || !value.startsWith("{{")) {
        if (field.enum) assert.ok(field.enum.includes(value), `${signature} invalid ${key}`);
      }
    }
  }
  const access = role === "selected" ? "{{selectedAccessToken}}" : `{{${role}AccessToken}}`;
  const bodyText = body ? JSON.stringify(body, null, 2)
    .replace(/"({{(?:expectedTotalPaise|packingQuantity|returnQuantity)}})"/g, "$1") : undefined;
  for (const variable of [urlPath, bodyText, ...query.map((param) => param.value),
    ...Object.keys(capture).map((key) => `{{${key}}}`), ...(role && role !== "selected" ? [access] : [])]) {
    reference(variable);
  }

  const description = [operation.description, notes,
    body && "Edit the example body before sending. Optional fields can be omitted if the route allows it.",
    role === "selected" && "Set authApp to customer, vendor, or rider. This uses that app’s saved bearer token.",
  ].filter(Boolean).join("\n\n");
  const originalRequest = {
    method, header: [{ key: "Accept", value: "application/json" },
      ...(body ? [{ key: "Content-Type", value: "application/json" }] : [])],
    auth: role ? { type: "bearer", bearer: [{ key: "token", value: access, type: "string" }] } : { type: "noauth" },
    url: { raw, host: ["{{baseUrl}}"], path: urlPath.slice(1).split("/"), ...(query.length && { query }) },
    ...(body && { body: { mode: "raw", raw: bodyText, options: { raw: { language: "json" } } } }),
  };
  const successes = [{ status, message, data, meta }, ...also].map((example) => ({
    status: example.status,
    name: `${example.status} ${example.name ?? example.message}`,
    data: { success: true, message: example.message, data: example.data, meta: example.meta ?? {}, error: null },
  }));
  const failures = [...errors, ...(role ? [unauthorized] : []), ...(operation["x-roles"] ? [forbidden] : [])];
  if (failures.length === 0) {
    failures.push(failure(500, "INTERNAL_ERROR", "Something went wrong. Please try again."));
  }
  const variants = [...successes, ...failures.map((example) => ({ ...example, name: `${example.status} ${example.code}` }))];

  const tests = [
    "const payload = pm.response.json();",
    'pm.test("Standard response envelope", function () {',
    '  pm.expect(payload.success).to.eql(pm.response.code >= 200 && pm.response.code < 300);',
    '  pm.expect(payload).to.have.property("data");',
    '  pm.expect(pm.response.headers.has("X-Request-ID")).to.be.true;',
    "});",
    `pm.test("Expected success status", function () { pm.expect(pm.response.code).to.be.oneOf(${JSON.stringify(successes.map((example) => example.status))}); });`,
  ];
  if (Object.keys(capture).length || clear.length) {
    tests.push("if (payload.success) {",
      ...clear.map((key) => `  pm.environment.unset(${JSON.stringify(key)});`),
      ...Object.entries(capture).flatMap(([key, expression]) => [
        `  const ${key}Value = ${expression};`,
        `  if (${key}Value != null) pm.environment.set(${JSON.stringify(key)}, String(${key}Value));`,
      ]), "}");
  }
  const event = [{ listen: "test", script: { type: "text/javascript", exec: tests } }];
  if (role === "selected") {
    event.unshift({ listen: "prerequest", script: { type: "text/javascript", exec: [
      'const app = pm.variables.get("authApp");',
      'if (!["customer", "vendor", "rider"].includes(app)) throw new Error("Set authApp to customer, vendor, or rider.");',
      'pm.variables.set("selectedAccessToken", pm.variables.get(app + "AccessToken") || "");',
    ] } });
  }
  return {
    name, request: { ...originalRequest, description }, event,
    response: variants.map((example) => ({
      name: example.name, originalRequest,
      status: STATUS_CODES[example.status], code: example.status, _postman_previewlanguage: "json",
      header: [{ key: "Content-Type", value: "application/json" }, { key: "X-Request-ID", value: "postman-example" }],
      cookie: [], body: JSON.stringify(example.data, null, 2),
    })),
  };
}

const item = buildFolders({ folder, request, uuid, failure, conflict, missing, invalid, otpDisabled, paged });
const expected = Object.entries(paths).flatMap(([path, methods]) =>
  Object.keys(methods).filter(() => !path.startsWith(`${api}/admin/`)).map((method) => `${method.toUpperCase()} ${path}`)
);
for (const operation of expected) assert.ok(covered.has(operation), `Missing Postman operation ${operation}`);

const collection = {
  info: {
    name: "Apna Blinkit | Customer, Rider and Vendor APIs",
    description: "Requests for the three apps plus the admin calls needed for workflow setup and dispatch. Import the paired Local Demo environment. Response examples illustrate the current handlers and use sample IDs. Start with the walkthrough in backend/docs/postman/README.md. Run state-changing requests individually against a disposable demo database.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  item,
};
const environment = {
  name: "Apna Blinkit | Local Demo",
  values: Object.entries(variables).map(([key, value]) => ({
    key, value, type: privateVariables.has(key) ? "secret" : "default", enabled: true,
  })),
  _postman_variable_scope: "environment",
};

for (const [name, content] of [
  ["Apna-Blinkit.postman_collection.json", collection],
  ["Apna-Blinkit-Local.postman_environment.json", environment],
]) {
  const filename = join(__dirname, "../docs/postman", name);
  const json = `${JSON.stringify(content, null, 2)}\n`;
  if (process.argv.includes("--check")) {
    assert.equal(readFileSync(filename, "utf8").replace(/\r\n/g, "\n"), json, `${name} is stale`);
  } else {
    writeFileSync(filename, json);
  }
}
console.log(`Postman coverage: ${expected.length} app/shared operations + ${covered.size - expected.length} admin operations.`);
