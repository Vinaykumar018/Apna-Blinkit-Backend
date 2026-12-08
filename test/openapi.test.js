// The OpenAPI file is generated from the app; these tests keep it current and use it
// to check that every route under an app's prefix is locked to that app's role.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://test@127.0.0.1:1/none";
process.env.JWT_SECRET = "test-secret-only-used-by-the-test-suite";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");
const { buildOpenApi } = require("../src/docs/openapi");
const committed = require("../docs/openapi.json");

const { spec, undocumented } = buildOpenApi(app);
const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, op]) => ({ method, path, op }))
);

test("docs/openapi.json matches the routes and validators (run `npm run openapi` if not)", () => {
  assert.deepEqual(committed, JSON.parse(JSON.stringify(spec)));
});

test("every endpoint is described in docs/API.md", () => {
  assert.deepEqual(undocumented, []);
});

test("every route under an app's prefix needs that app's role", () => {
  const publicRoutes = new Set([
    "get /api/v1/admin/health",
    "post /api/v1/admin/login",
    "get /api/v1/delivery/health",
  ]);
  const roleFor = {
    "/api/v1/admin/": "super_admin",
    "/api/v1/customer/": "customer",
    "/api/v1/vendor/": "vendor",
    "/api/v1/delivery/": "delivery_partner",
  };
  for (const { method, path, op } of operations) {
    const prefix = Object.keys(roleFor).find((p) => path.startsWith(p));
    if (!prefix || publicRoutes.has(`${method} ${path}`)) continue;
    assert.deepEqual(op["x-roles"], [roleFor[prefix]], `${method.toUpperCase()} ${path} must need ${roleFor[prefix]}`);
    assert.deepEqual(op.security, [{ bearerAuth: [] }], `${method.toUpperCase()} ${path} must need a token`);
  }
});

test("request schemas are the server's own validation rules", () => {
  const deliver = spec.paths["/api/v1/delivery/tasks/{id}/deliver"].post;
  const body = deliver.requestBody.content["application/json"].schema;
  assert.deepEqual(body.required, ["otp"]);
  assert.equal(body.additionalProperties, false, "unknown fields are rejected");
  assert.deepEqual(deliver.parameters[0].schema, { type: "string", format: "uuid" });

  const checkout = spec.paths["/api/v1/customer/checkout"].post.requestBody.content["application/json"].schema;
  assert.deepEqual(checkout.properties.paymentMethod.enum, ["cod"], "online payment is not offered");

  const upload = spec.paths["/api/v1/admin/products/{id}/images"].post.requestBody.content;
  assert.ok(upload["image/jpeg"], "image uploads send the file itself");
});
