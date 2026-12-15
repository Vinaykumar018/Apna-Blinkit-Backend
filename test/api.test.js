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

const db = require("../src/config/db");
const authRepository = require("../src/modules/auth/auth.repository");
const vendorRepository = require("../src/modules/vendor/vendor.repository");
const riderRepository = require("../src/modules/rider/rider.repository");
const serviceAreaRepository = require("../src/modules/serviceArea/serviceArea.repository");
const auditRepository = require("../src/modules/audit/audit.repository");
const categoryRepository = require("../src/modules/category/category.repository");
const deliveryRepository = require("../src/modules/delivery/delivery.repository");
const database = require("../src/config/db");
const cartService = require("../src/modules/cart/cart.service");
const env = require("../src/config/env");
const { signAccessToken } = require("../src/utils/jwt");
const app = require("../src/app");

const PASSWORD = "correct-password";
const HASH = bcrypt.hashSync(PASSWORD, 4);

const users = {
  1: { id: 1, name: "Admin", email: "admin@test.local", phone: "+919000000001", role: "super_admin", is_active: true },
  2: { id: 2, name: "Customer", email: "customer@test.local", phone: "+919000000002", role: "customer", is_active: true },
  3: { id: 3, name: "Rider", email: "rider@test.local", phone: "+919000000003", role: "delivery_partner", is_active: true },
  4: { id: 4, name: "Disabled", email: "disabled@test.local", phone: "+919000000004", role: "customer", is_active: false },
};
for (const user of Object.values(users)) user.password_hash = HASH;

const tokenFor = (id, role = users[id].role) => signAccessToken({ userId: id, sessionId: `session-${id}`, role });
const admin = tokenFor(1);
const customer = tokenFor(2);
const rider = tokenFor(3);

let created = [];

// No database: transactions are no-ops, and any other SQL fails loudly.
const unexpectedQuery = async (text) => {
  throw new Error(`Unexpected SQL in a no-database test: ${String(text).slice(0, 80)}`);
};
db.setPoolForTests({
  query: unexpectedQuery,
  connect: async () => ({
    query: async (text) => (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text) ? { rows: [], rowCount: 0 } : unexpectedQuery(text)),
    release() {},
  }),
});

const sessions = [];
const realFindUserById = authRepository.findUserById;
authRepository.findUserById = async (id) => users[id] || null;
authRepository.findSessionUser = async (sessionId, userId) =>
  sessionId === `session-${userId}` && users[userId]
    ? { ...users[userId], session_id: sessionId, session_app: "test" }
    : null;
authRepository.findUserByIdentifier = async ({ email }) =>
  Object.values(users).find((u) => u.email === email) || null;
authRepository.findUserByPhone = async () => null;
authRepository.findUserByEmail = async () => null;
authRepository.createUser = async (data) => {
  created.push(data);
  return { id: 99, ...data, is_active: data.isActive ?? true, created_at: new Date().toISOString() };
};
authRepository.createSession = async (session) => {
  sessions.push(session);
  return `session-${session.userId}`;
};
authRepository.touchLastLogin = async () => {};
auditRepository.record = async () => {};
vendorRepository.createVendor = async () => "vendor-1";
vendorRepository.findVendorById = async (id) => ({ id, status: "pending" });
vendorRepository.findVendorByUserId = async () => null;
serviceAreaRepository.findAreaById = async (id) => ({ id, name: "Test Town" });
riderRepository.createProfile = async () => {};
riderRepository.findById = async (id) => ({ id, status: "pending", isOnline: lastOnline });
deliveryRepository.listTasks = async ({ riderId }) => ({
  items: [{ id: "delivery-1", riderId, status: "assigned" }],
  total: riderId ? 1 : 0,
});
let lastOnline = false;
let lastOnlineUser = null;
riderRepository.setOnline = async (userId, isOnline) => {
  lastOnlineUser = userId;
  lastOnline = isOnline;
  return true;
};
const categoryNames = {};
categoryRepository.slugTaken = async () => false;
categoryRepository.create = async ({ name }) => {
  const id = "00000000-0000-4000-8000-000000000007";
  categoryNames[id] = name;
  return id;
};
categoryRepository.findById = async (id) => (categoryNames[id] ? { id, name: categoryNames[id], parentId: null } : null);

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

test("requests get a safe request id and preserve a valid incoming id", async () => {
  const generated = await fetch(`${base}/health`);
  const generatedId = generated.headers.get("x-request-id");
  assert.ok(generatedId);
  assert.match(generatedId, /^[0-9a-f-]{36}$/);

  const supplied = await fetch(`${base}/health`, { headers: { "X-Request-ID": "admin-debug_123" } });
  assert.equal(supplied.headers.get("x-request-id"), "admin-debug_123");

  const invalid = await fetch(`${base}/health`, { headers: { "X-Request-ID": "bad id" } });
  assert.notEqual(invalid.headers.get("x-request-id"), "bad id");
  assert.match(invalid.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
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
  const original = categoryRepository.create;
  categoryRepository.create = async () => {
    throw new Error('relation "categories" does not exist');
  };
  const originalLog = console.error;
  console.error = () => {};
  try {
    const { status, body } = await call("POST", "/api/v1/admin/categories", {
      token: admin,
      body: { name: "Snacks" },
    });
    assert.equal(status, 500);
    assert.equal(body.error.code, "INTERNAL_ERROR");
    assert.doesNotMatch(JSON.stringify(body), /relation|categories" does not exist|stack/);
  } finally {
    categoryRepository.create = original;
    console.error = originalLog;
  }
});

// ---------------------------------------------------------------- authentication

test("protected routes reject requests without a token", async () => {
  for (const [method, path] of [
    ["POST", "/api/v1/admin/categories"],
    ["POST", "/api/v1/admin/products"],
    ["GET", "/api/v1/admin/vendors"],
    ["POST", "/api/v1/admin/vendors"],
    ["GET", "/api/v1/admin/stores"],
    ["POST", "/api/v1/admin/stores"],
    ["GET", "/api/v1/admin/service-areas"],
    ["PATCH", "/api/v1/admin/zones/00000000-0000-4000-8000-000000000000"],
    ["GET", "/api/v1/admin/audit-logs"],
    ["GET", "/api/v1/customer/cart"],
    ["POST", "/api/v1/customer/checkout"],
    ["GET", "/api/v1/customer/orders"],
    ["GET", "/api/v1/vendor/orders"],
    ["GET", "/api/v1/admin/orders"],
    ["GET", "/api/v1/delivery/assigned"],
    ["GET", "/api/v1/admin/dashboard"],
  ]) {
    const { status } = await call(method, path, method === "GET" ? {} : { body: {} });
    assert.equal(status, 401, `${method} ${path} should need a token`);
  }
});

test("admin sign-in stays open while admin operations need a token", async () => {
  assert.equal((await call("GET", "/api/v1/admin/health")).status, 200);
  const adminLogin = await call("POST", "/api/v1/admin/login", { body: { email: "nobody@test.local", password: "x" } });
  assert.equal(adminLogin.status, 401);
  assert.equal(adminLogin.body.message, "Invalid credentials");
});

test("a token signed with another secret is rejected", async () => {
  const forged = jwt.sign({ sid: "session-1", role: "super_admin" }, "someone-elses-secret", { subject: "1" });
  const { status } = await call("GET", "/api/v1/admin/dashboard", { token: forged });
  assert.equal(status, 401);
});

test("a deactivated account cannot use an old token", async () => {
  const { status } = await call("GET", "/api/v1/customer/orders", { token: tokenFor(4) });
  assert.equal(status, 401);
});

test("the role comes from the database, not from the token", async () => {
  // A customer who edits their token to claim super_admin is still a customer.
  const claimsAdmin = tokenFor(2, "super_admin");
  const { status } = await call("POST", "/api/v1/admin/categories", {
    token: claimsAdmin,
    body: { name: "Snacks" },
  });
  assert.equal(status, 403);
});

// ---------------------------------------------------------------- roles

test("only the Super Admin can change the catalogue, vendors and order status", async () => {
  for (const [method, path, body] of [
    ["POST", "/api/v1/admin/categories", { name: "Snacks" }],
    ["POST", "/api/v1/admin/products", { name: "Milk" }],
    ["POST", "/api/v1/admin/vendors", { businessName: "A", ownerName: "B", phone: "9000000000" }],
    ["POST", "/api/v1/admin/stores", {}],
    ["POST", "/api/v1/admin/service-areas", { name: "X", state: "Y" }],
    ["POST", "/api/v1/admin/orders/00000000-0000-4000-8000-000000000000/cancel", { reason: "Testing" }],
    ["GET", "/api/v1/admin/delivery-tasks", undefined],
    ["GET", "/api/v1/admin/delivery-tasks/recovery", undefined],
    ["POST", "/api/v1/admin/delivery-tasks/00000000-0000-4000-8000-000000000000/assign", {
      riderId: "00000000-0000-4000-8000-000000000001",
    }],
    ["POST", "/api/v1/admin/delivery-tasks/00000000-0000-4000-8000-000000000000/recover-assignment", {
      reason: "Not accepted in time",
    }],
  ]) {
    const { status } = await call(method, path, { token: customer, body });
    assert.equal(status, 403, `customer must not ${method} ${path}`);
  }

  const { status, body } = await call("POST", "/api/v1/admin/categories", {
    token: admin,
    body: { name: "Snacks" },
  });
  assert.equal(status, 201);
  assert.equal(body.data.name, "Snacks");
});

test("customers cannot use rider endpoints and riders cannot use the cart", async () => {
  assert.equal((await call("GET", "/api/v1/delivery/assigned", { token: customer })).status, 403);
  assert.equal((await call("GET", "/api/v1/customer/cart", { token: rider })).status, 403);
  assert.equal((await call("GET", "/api/v1/customer/orders", { token: admin })).status, 403);
  assert.equal((await call("GET", "/api/v1/vendor/orders", { token: customer })).status, 403);
});

// ---------------------------------------------------------------- ownership

test("a rider only sees and updates their own deliveries", async () => {
  const assigned = await call("GET", "/api/v1/delivery/assigned", { token: rider });
  assert.equal(assigned.body.data[0].riderId, 3);

  const availability = await call("PATCH", "/api/v1/delivery/availability", {
    token: rider,
    body: { isOnline: true },
  });
  assert.equal(availability.status, 200);
  assert.equal(lastOnlineUser, 3);
  assert.equal(availability.body.data.isOnline, true);
});

test("delivery pickup rejects rider requests before an assigned task exists", async () => {
  const taskId = "00000000-0000-4000-8000-000000000001";
  const stopId = "00000000-0000-4000-8000-000000000002";
  const original = deliveryRepository.findTask;
  deliveryRepository.findTask = async () => null;
  try {
    const path = `/api/v1/delivery/tasks/${taskId}/stops/${stopId}/pickup`;
    assert.equal((await call("POST", path, { token: rider, body: {} })).status, 400);
    assert.equal((await call("POST", path, { token: rider, body: { pickupCode: "ABCDEF" } })).status, 400);
    const result = await call("POST", path, { token: rider, body: { pickupCode: "123456" } });
    assert.equal(result.status, 404);
  } finally {
    deliveryRepository.findTask = original;
  }
});

test("completing a delivery needs a delivery code from the assigned rider only", async () => {
  const path = "/api/v1/delivery/tasks/00000000-0000-4000-8000-000000000001/deliver";
  assert.equal((await call("POST", path, { token: rider, body: {} })).status, 400, "code required");
  assert.equal((await call("POST", path, { token: customer, body: { otp: "1234" } })).status, 403);
});

// ---------------------------------------------------------------- login and registration

const login = (body) => call("POST", "/api/v1/auth/login", { body: { app: "customer", ...body } });

test("login gives the same answer for an unknown email and a wrong password", async () => {
  const unknown = await login({ email: "nobody@test.local", password: PASSWORD });
  const wrong = await login({ email: "customer@test.local", password: "wrong" });
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(unknown.body.message, wrong.body.message);
  assert.equal(unknown.body.error.code, "INVALID_CREDENTIALS");
});

test("an inactive account is reported only to someone with the right password", async () => {
  const wrong = await login({ email: "disabled@test.local", password: "wrong" });
  const right = await login({ email: "disabled@test.local", password: PASSWORD });
  assert.equal(wrong.status, 401);
  assert.equal(right.status, 403);
  assert.equal(right.body.error.code, "ACCOUNT_DISABLED");
});

test("each app signs in only its own users", async () => {
  const riderInCustomerApp = await login({ email: "rider@test.local", password: PASSWORD });
  assert.equal(riderInCustomerApp.status, 403);
  assert.equal(riderInCustomerApp.body.error.code, "WRONG_APP");

  const adminInApp = await login({ email: "admin@test.local", password: PASSWORD, app: "vendor" });
  assert.equal(adminInApp.status, 403);

  const noApp = await call("POST", "/api/v1/auth/login", { body: { email: "customer@test.local", password: PASSWORD } });
  assert.equal(noApp.status, 400);
});

test("a successful login returns an access token and a refresh token", async () => {
  const { status, body } = await login({ email: "customer@test.local", password: PASSWORD });
  assert.equal(status, 200);
  assert.equal(body.data.tokenType, "Bearer");
  assert.ok(body.data.accessToken);
  assert.ok(body.data.refreshToken.length >= 40);
  assert.ok(body.data.expiresIn > 0);
  assert.equal(body.data.user.password_hash, undefined);
  // Only a hash of the refresh token is stored.
  assert.notEqual(sessions.at(-1).refreshTokenHash, body.data.refreshToken);

  const me = await call("GET", "/api/v1/auth/me", { token: body.data.accessToken });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.role, "customer");
});

test("customers are signed in on sign-up; vendors and riders wait for approval", async () => {
  created = [];
  const shopper = await call("POST", "/api/v1/auth/register/customer", {
    body: { name: "Shopper", phone: "92222 22222", password: "secret-123" },
  });
  assert.equal(shopper.status, 201);
  assert.ok(shopper.body.data.accessToken);
  assert.equal(created[0].role, "customer");
  assert.equal(created[0].phone, "+919222222222", "phones are stored as +91XXXXXXXXXX");

  const vendor = await call("POST", "/api/v1/auth/register/vendor", {
    body: { name: "Shop Owner", phone: "9111111111", password: "secret-123", businessName: "Gupta Kirana" },
  });
  assert.equal(vendor.status, 201);
  assert.equal(vendor.body.data.accessToken, undefined);
  assert.equal(created[1].isActive, false);
  assert.equal(created[1].role, "vendor");

  const riderSignUp = await call("POST", "/api/v1/auth/register/rider", {
    body: {
      name: "Ravi",
      phone: "9333333333",
      password: "secret-123",
      serviceAreaId: "00000000-0000-4000-8000-000000000001",
      vehicleType: "motorcycle",
    },
  });
  assert.equal(riderSignUp.status, 201);
  assert.equal(riderSignUp.body.data.accessToken, undefined);
  assert.equal(created[2].isActive, false);
  assert.equal(created[2].role, "delivery_partner");
});

test("sign-up checks the phone number and password", async () => {
  const shortPassword = await call("POST", "/api/v1/auth/register/customer", {
    body: { name: "A", phone: "9444444444", password: "short" },
  });
  assert.equal(shortPassword.status, 400);
  const badPhone = await call("POST", "/api/v1/auth/register/customer", {
    body: { name: "A", phone: "12345", password: "long-enough" },
  });
  assert.equal(badPhone.status, 400);
  const sneakyRole = await call("POST", "/api/v1/auth/register/customer", {
    body: { name: "A", phone: "9444444444", password: "long-enough", role: "super_admin" },
  });
  assert.equal(sneakyRole.status, 400, "unknown fields such as role are refused");
});

test("nobody can sign up as super_admin", async () => {
  const { status } = await call("POST", "/api/v1/auth/register/super_admin", {
    body: { name: "X", phone: "9333333333", password: "secret-123" },
  });
  assert.equal(status, 404);
});

test("codes by SMS are off until a provider is chosen", async () => {
  const { status, body } = await call("POST", "/api/v1/auth/otp/request", {
    body: { phone: "9000000002", purpose: "login" },
  });
  assert.equal(status, 503);
  assert.equal(body.error.code, "OTP_DISABLED");
});

// Runs last: it uses up the sign-in attempts for this IP address.
test("repeated sign-in attempts are rate limited", async () => {
  let last;
  for (let i = 0; i < 12; i += 1) {
    last = await login({ email: "customer@test.local", password: "wrong" });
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
  const original = categoryRepository.create;
  categoryRepository.create = async () => {
    throw Object.assign(new Error('duplicate key value violates "categories_slug_key"'), { code: "23505" });
  };
  try {
    const { status, body } = await call("POST", "/api/v1/admin/categories", {
      token: admin,
      body: { name: "Dairy" },
    });
    assert.equal(status, 409);
    assert.doesNotMatch(body.message, /categories_slug_key/);
  } finally {
    categoryRepository.create = original;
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
  const saved = { ...env, adminSeed: { ...env.adminSeed }, delivery: { ...env.delivery } };
  try {
    env.nodeEnv = "production";
    env.jwtSecret = "change-this-secret";
    env.corsOrigin = "*";
    env.adminSeed.password = "change-this-password";
    env.delivery.otpMode = "static";
    const problems = env.getEnvProblems({ forSeeder: true }).join("\n");
    assert.match(problems, /JWT_SECRET/);
    assert.match(problems, /CORS_ORIGIN/);
    assert.match(problems, /ADMIN_PASSWORD/);
    assert.match(problems, /DELIVERY_OTP_MODE=static/);
    assert.doesNotMatch(problems, /change-this/);

    env.jwtSecret = "x".repeat(40);
    env.corsOrigin = "https://admin.example.com";
    env.adminSeed.password = "a-long-strong-password";
    env.delivery.otpMode = "disabled";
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

test("remote database connections verify TLS certificates", () => {
  assert.equal(database.sslConfig("postgresql://user:pass@localhost:5432/app"), false);
  assert.deepEqual(
    database.sslConfig("postgresql://user:pass@db.example.com:5432/app"),
    { rejectUnauthorized: true }
  );
  const supabase = database.sslConfig("postgresql://user:pass@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres");
  assert.equal(supabase.rejectUnauthorized, true);
  assert.match(supabase.ca, /BEGIN CERTIFICATE/);
});

test("online payments cannot be configured or offered before integration", () => {
  const saved = env.orders.paymentMethods;
  try {
    env.orders.paymentMethods = ["cod", "online"];

    assert.deepEqual(cartService.quote([]).paymentMethods, ["cod"]);
    assert.match(env.getEnvProblems().join("\n"), /ORDER_PAYMENT_METHODS may only list 'cod'/);
  } finally {
    env.orders.paymentMethods = saved;
  }
});

test("checkout rejects online payment before reaching the order service", async () => {
  const { status } = await call("POST", "/api/v1/customer/checkout", {
    token: customer,
    body: {
      addressId: "00000000-0000-4000-8000-000000000001",
      paymentMethod: "online",
      expectedTotalPaise: 1000,
      idempotencyKey: "online-not-ready",
    },
  });
  assert.equal(status, 400);
});
