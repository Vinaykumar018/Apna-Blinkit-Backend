// API tests that run without a database: repository functions are replaced
// with in-memory stubs, and DATABASE_URL points at a closed local port so an
// accidental real query fails instead of reaching a shared database.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://test@127.0.0.1:1/none";
process.env.JWT_SECRET = "test-secret-only-used-by-the-test-suite";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const authRepository = require("../src/modules/auth/auth.repository");
const categoryRepository = require("../src/modules/category/category.repository");
const orderRepository = require("../src/modules/order/order.repository");
const cartRepository = require("../src/modules/cart/cart.repository");
const deliveryRepository = require("../src/modules/delivery/delivery.repository");
const env = require("../src/config/env");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const PASSWORD = "correct-password";
const HASH = bcrypt.hashSync(PASSWORD, 4);

const users = {
  1: { id: 1, name: "Admin", email: "admin@test.local", phone: "9000000001", role: "super_admin", is_active: true },
  2: { id: 2, name: "Customer", email: "customer@test.local", phone: "9000000002", role: "customer", is_active: true },
  3: { id: 3, name: "Rider", email: "rider@test.local", phone: "9000000003", role: "delivery_partner", is_active: true },
  4: { id: 4, name: "Disabled", email: "disabled@test.local", phone: "9000000004", role: "customer", is_active: false },
};
for (const user of Object.values(users)) user.password_hash = HASH;

const tokenFor = (id) => signToken({ id, role: users[id].role });
const admin = tokenFor(1);
const customer = tokenFor(2);
const rider = tokenFor(3);

let created = [];
let lastOrderFilters = null;

const realFindUserById = authRepository.findUserById;
authRepository.findUserById = async (id) => users[id] || null;
authRepository.findUserByIdentifier = async ({ email }) =>
  Object.values(users).find((u) => u.email === email) || null;
authRepository.findUserByPhone = async () => null;
authRepository.findUserByEmail = async () => null;
authRepository.createUser = async (data) => {
  created.push(data);
  return { id: 99, ...data, is_active: data.isActive, created_at: new Date().toISOString() };
};
categoryRepository.createCategory = async ({ name }) => ({ id: 7, name, slug: name.toLowerCase() });
orderRepository.listOrders = async (filters) => {
  lastOrderFilters = filters;
  return { items: [], filters };
};

let server;
let base;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function call(method, path, { token, body, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined || raw !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

// ---------------------------------------------------------------- envelope

test("success responses use the documented envelope", async () => {
  const { status, body } = await call("GET", "/health");
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(body.error, null);
  assert.deepEqual(body.meta, {});
});

test("unknown routes return a 404 envelope", async () => {
  const { status, body } = await call("GET", "/api/v1/nope");
  assert.equal(status, 404);
  assert.equal(body.success, false);
  assert.equal(body.error.code, "NOT_FOUND");
});

test("malformed JSON returns 400, not 500", async () => {
  const { status, body } = await call("POST", "/api/v1/auth/login", { raw: '{"email":' });
  assert.equal(status, 400);
  assert.equal(body.error.code, "BAD_REQUEST");
});

test("unexpected errors hide internal details", async () => {
  const original = categoryRepository.createCategory;
  categoryRepository.createCategory = async () => {
    throw new Error('relation "categories" does not exist');
  };
  const originalLog = console.error;
  console.error = () => {};
  try {
    const { status, body } = await call("POST", "/api/v1/categories", {
      token: admin,
      body: { name: "Snacks" },
    });
    assert.equal(status, 500);
    assert.equal(body.error.code, "INTERNAL_ERROR");
    assert.doesNotMatch(JSON.stringify(body), /relation|categories" does not exist|stack/);
  } finally {
    categoryRepository.createCategory = original;
    console.error = originalLog;
  }
});

// ---------------------------------------------------------------- authentication

test("protected routes reject requests without a token", async () => {
  for (const [method, path] of [
    ["POST", "/api/v1/categories"],
    ["POST", "/api/v1/products"],
    ["GET", "/api/v1/admin/vendors"],
    ["POST", "/api/v1/admin/vendors"],
    ["GET", "/api/v1/admin/stores"],
    ["POST", "/api/v1/admin/stores"],
    ["GET", "/api/v1/admin/service-areas"],
    ["PATCH", "/api/v1/admin/zones/00000000-0000-4000-8000-000000000000"],
    ["GET", "/api/v1/admin/audit-logs"],
    ["GET", "/api/v1/cart"],
    ["GET", "/api/v1/orders"],
    ["PATCH", "/api/v1/orders/1/status"],
    ["GET", "/api/v1/delivery/assigned"],
    ["GET", "/api/v1/admin/dashboard"],
  ]) {
    const { status } = await call(method, path, method === "GET" ? {} : { body: {} });
    assert.equal(status, 401, `${method} ${path} should need a token`);
  }
});

test("admin sign-in stays open while admin operations need a token", async () => {
  assert.equal((await call("GET", "/api/v1/admin/health")).status, 200);
  const login = await call("POST", "/api/v1/admin/login", { body: { email: "nobody@test.local", password: "x" } });
  assert.equal(login.status, 401);
  assert.equal(login.body.message, "Invalid credentials");
});

test("a token signed with another secret is rejected", async () => {
  const forged = jwt.sign({ id: 1, role: "super_admin" }, "someone-elses-secret");
  const { status } = await call("GET", "/api/v1/admin/dashboard", { token: forged });
  assert.equal(status, 401);
});

test("a deactivated account cannot use an old token", async () => {
  const { status } = await call("GET", "/api/v1/orders", { token: tokenFor(4) });
  assert.equal(status, 401);
});

test("the role comes from the database, not from the token", async () => {
  // A customer who edits their token to claim super_admin is still a customer.
  const claimsAdmin = signToken({ id: 2, role: "super_admin" });
  const { status } = await call("POST", "/api/v1/categories", {
    token: claimsAdmin,
    body: { name: "Snacks" },
  });
  assert.equal(status, 403);
});

// ---------------------------------------------------------------- roles

test("only the Super Admin can change the catalogue, vendors and order status", async () => {
  for (const [method, path, body] of [
    ["POST", "/api/v1/categories", { name: "Snacks" }],
    ["POST", "/api/v1/products", { name: "Milk", price: 56 }],
    ["POST", "/api/v1/admin/vendors", { businessName: "A", ownerName: "B", phone: "9000000000" }],
    ["POST", "/api/v1/admin/stores", {}],
    ["POST", "/api/v1/admin/service-areas", { name: "X", state: "Y" }],
    ["PATCH", "/api/v1/orders/1/status", { status: "accepted" }],
  ]) {
    const { status } = await call(method, path, { token: customer, body });
    assert.equal(status, 403, `customer must not ${method} ${path}`);
  }

  const { status, body } = await call("POST", "/api/v1/categories", {
    token: admin,
    body: { name: "Snacks" },
  });
  assert.equal(status, 201);
  assert.equal(body.data.name, "Snacks");
});

test("customers cannot use rider endpoints and riders cannot use the cart", async () => {
  assert.equal((await call("GET", "/api/v1/delivery/assigned", { token: customer })).status, 403);
  assert.equal((await call("GET", "/api/v1/cart", { token: rider })).status, 403);
});

// ---------------------------------------------------------------- ownership

test("a customer only ever sees their own cart", async () => {
  const { body } = await call("GET", "/api/v1/cart?customerId=1", { token: customer });
  assert.equal(body.data.customerId, 2);
});

test("a customer only ever lists their own orders", async () => {
  await call("GET", "/api/v1/orders?customerId=1", { token: customer });
  assert.equal(lastOrderFilters.customerId, 2);

  await call("GET", "/api/v1/orders?customerId=1", { token: admin });
  assert.equal(lastOrderFilters.customerId, "1");
});

test("an order that is not the customer's looks like it does not exist", async () => {
  const original = orderRepository.findOrderById;
  orderRepository.findOrderById = async (id) => ({ id, customerId: 1 });
  try {
    assert.equal((await call("GET", "/api/v1/orders/5", { token: customer })).status, 404);
    assert.equal((await call("GET", "/api/v1/orders/5", { token: admin })).status, 200);
  } finally {
    orderRepository.findOrderById = original;
  }
});

test("a new order is always placed for the signed-in customer", async () => {
  const { body } = await call("POST", "/api/v1/orders", {
    token: customer,
    body: { vendorId: "1", address: "House 1", paymentMethod: "cod", customerId: 1 },
  });
  assert.equal(body.data.customerId, 2);
});

test("a rider only sees and updates their own deliveries", async () => {
  const assigned = await call("GET", "/api/v1/delivery/assigned?partnerId=1", { token: rider });
  assert.equal(assigned.body.data.partnerId, 3);

  const availability = await call("PATCH", "/api/v1/delivery/availability", {
    token: rider,
    body: { isOnline: true },
  });
  assert.equal(availability.body.data.partnerId, 3);
});

// ---------------------------------------------------------------- login and registration

test("login gives the same answer for an unknown email and a wrong password", async () => {
  const unknown = await call("POST", "/api/v1/auth/login", {
    body: { email: "nobody@test.local", password: PASSWORD },
  });
  const wrong = await call("POST", "/api/v1/auth/login", {
    body: { email: "customer@test.local", password: "wrong" },
  });
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(unknown.body.message, wrong.body.message);
});

test("an inactive account is reported only to someone with the right password", async () => {
  const wrong = await call("POST", "/api/v1/auth/login", {
    body: { email: "disabled@test.local", password: "wrong" },
  });
  const right = await call("POST", "/api/v1/auth/login", {
    body: { email: "disabled@test.local", password: PASSWORD },
  });
  assert.equal(wrong.status, 401);
  assert.equal(right.status, 403);
});

test("a successful login returns a token", async () => {
  const { status, body } = await call("POST", "/api/v1/auth/login", {
    body: { email: "customer@test.local", password: PASSWORD },
  });
  assert.equal(status, 200);
  assert.ok(body.data.token);
  assert.equal(body.data.user.password_hash, undefined);
});

test("vendors and riders who sign up wait for approval; customers do not", async () => {
  created = [];
  const vendor = await call("POST", "/api/v1/auth/register", {
    body: { name: "Shop", phone: "9111111111", password: "secret1", role: "vendor" },
  });
  assert.equal(vendor.status, 201);
  assert.equal(vendor.body.data.token, null);
  assert.equal(created[0].isActive, false);

  const shopper = await call("POST", "/api/v1/auth/register", {
    body: { name: "Shopper", phone: "9222222222", password: "secret1" },
  });
  assert.equal(shopper.status, 201);
  assert.ok(shopper.body.data.token);
  assert.equal(created[1].isActive, true);
});

test("nobody can sign up as super_admin", async () => {
  const { status } = await call("POST", "/api/v1/auth/register", {
    body: { name: "X", phone: "9333333333", password: "secret1", role: "super_admin" },
  });
  assert.equal(status, 400);
});

// Runs last: it uses up the sign-in attempts for this IP address.
test("repeated sign-in attempts are rate limited", async () => {
  let last;
  for (let i = 0; i < 12; i += 1) {
    last = await call("POST", "/api/v1/auth/login", {
      body: { email: "customer@test.local", password: "wrong" },
    });
  }
  assert.equal(last.status, 429);
  assert.equal(last.body.error.code, "TOO_MANY_REQUESTS");
});

// ---------------------------------------------------------------- validation

test("request bodies are checked before anything is saved", async () => {
  const missing = await call("POST", "/api/v1/admin/vendors", { token: admin, body: { ownerName: "B" } });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error.code, "VALIDATION_ERROR");
  assert.ok(missing.body.error.fields.some((f) => f.field === "businessName"));

  const unknown = await call("POST", "/api/v1/admin/service-areas", {
    token: admin,
    body: { name: "Bilhaur", state: "UP", isActive: true },
  });
  assert.equal(unknown.status, 400, "a new service area cannot be created already switched on");

  const badHours = await call("PUT", "/api/v1/admin/stores/00000000-0000-4000-8000-000000000000/hours", {
    token: admin,
    body: { hours: [{ dayOfWeek: 9, opensAt: "9am", closesAt: "18:00" }] },
  });
  assert.equal(badHours.status, 400);

  const emptyPatch = await call("PATCH", "/api/v1/admin/vendors/00000000-0000-4000-8000-000000000000", {
    token: admin,
    body: {},
  });
  assert.equal(emptyPatch.status, 400);
});

test("ids that are not UUIDs are a 404", async () => {
  assert.equal((await call("GET", "/api/v1/admin/stores/123", { token: admin })).status, 404);
  assert.equal((await call("GET", "/api/v1/stores?zoneId=abc")).status, 400);
});

test("the public store list needs a town or zone", async () => {
  const { status } = await call("GET", "/api/v1/stores");
  assert.equal(status, 400);
});

// ---------------------------------------------------------------- database

test("a duplicate record returns 409, not 500", async () => {
  const original = categoryRepository.createCategory;
  categoryRepository.createCategory = async () => {
    throw Object.assign(new Error('duplicate key value violates "categories_slug_key"'), { code: "23505" });
  };
  try {
    const { status, body } = await call("POST", "/api/v1/categories", {
      token: admin,
      body: { name: "Dairy" },
    });
    assert.equal(status, 409);
    assert.doesNotMatch(body.message, /categories_slug_key/);
  } finally {
    categoryRepository.createCategory = original;
  }
});

test("ids that are not UUIDs never reach the database", async () => {
  // Tokens from before the UUID migration carry numeric ids.
  assert.equal(await realFindUserById(1), null);
  assert.equal(await realFindUserById("1 OR 1=1"), null);
});

test("migration files are numbered and in order", () => {
  const { readMigrationFiles } = require("../src/database/migrate");
  const names = readMigrationFiles().map((f) => f.name);
  assert.ok(names.length > 0);
  assert.deepEqual([...names].sort(), names);
  assert.equal(new Set(names.map((n) => n.slice(0, 3))).size, names.length, "two migrations share a number");
});

test("a migration checked out with Windows line endings is not seen as edited", () => {
  const { checksumOf } = require("../src/database/migrate");
  const sql = "CREATE TABLE a (id INT);\nCREATE TABLE b (id INT);\n";
  assert.equal(checksumOf(sql.replace(/\n/g, "\r\n")), checksumOf(sql));
  assert.notEqual(checksumOf(sql + "-- edit\n"), checksumOf(sql));
});

// ---------------------------------------------------------------- configuration

test("production refuses weak or missing settings", () => {
  const saved = { ...env, adminSeed: { ...env.adminSeed } };
  try {
    env.nodeEnv = "production";
    env.jwtSecret = "change-this-secret";
    env.corsOrigin = "*";
    env.adminSeed.password = "change-this-password";
    const problems = env.getEnvProblems({ forSeeder: true }).join("\n");
    assert.match(problems, /JWT_SECRET/);
    assert.match(problems, /CORS_ORIGIN/);
    assert.match(problems, /ADMIN_PASSWORD/);
    assert.doesNotMatch(problems, /change-this/);

    env.jwtSecret = "x".repeat(40);
    env.corsOrigin = "https://admin.example.com";
    env.adminSeed.password = "a-long-strong-password";
    assert.deepEqual(env.getEnvProblems({ forSeeder: true }), []);
  } finally {
    Object.assign(env, saved);
  }
});

test("a missing JWT_SECRET is reported even in development", () => {
  const saved = env.jwtSecret;
  try {
    env.jwtSecret = "";
    assert.match(env.getEnvProblems().join("\n"), /JWT_SECRET is required/);
  } finally {
    env.jwtSecret = saved;
  }
});
