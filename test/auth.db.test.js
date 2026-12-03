// End-to-end sign-up and sign-in for every user type, against a real database.
// Runs only with RUN_DB_TESTS=1 (npm run test:db); everything is rolled back.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

const assert = require("node:assert/strict");
const { startRolledBackDatabase, startApi, randomPhone } = require("../test-support/db");
const env = require("../src/config/env");
const app = require("../src/app");

let database;
let server;
let api;
const suffix = Date.now().toString(36);
const ADMIN_PASSWORD = "admin-test-password";

// Captures codes printed by the "console" OTP provider.
const sentCodes = [];
const originalLog = console.log;

before(async () => {
  database = await startRolledBackDatabase();
  server = await startApi(app);
  api = server.api;
  console.log = (...args) => {
    const match = /^\[OTP:console\] (\w+) code for .*: (\d{6})$/.exec(args.join(" "));
    if (match) sentCodes.push({ purpose: match[1], code: match[2] });
    else originalLog(...args);
  };
});

after(async () => {
  console.log = originalLog;
  env.otp.provider = "disabled";
  if (server) await server.close();
  if (database) await database.rollback();
});

/** A Super Admin who signs in through /admin/login like the admin panel does. */
async function signInAdmin() {
  const bcrypt = require("bcryptjs");
  const phone = randomPhone();
  await database.client.query(
    `INSERT INTO users (name, phone, email, password_hash, role, is_active)
     VALUES ('Test Admin', $1, $2, $3, 'super_admin', TRUE)`,
    [phone, `admin-${phone.slice(-6)}-${suffix}@test.local`, await bcrypt.hash(ADMIN_PASSWORD, 4)]
  );
  const res = await api("POST", "/admin/login", { phone, password: ADMIN_PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { token: res.body.data.accessToken, id: res.body.data.user.id };
}

test("customer: sign up, sign in, renew, sign out", async (t) => {
  const phone = randomPhone();
  const localPhone = phone.slice(3); // "98xxxxxxxx", as people type it
  let tokens;

  await t.test("sign-up signs the customer in", async () => {
    const res = await api("POST", "/auth/register/customer", { name: "Asha", phone: localPhone, password: "first-password" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.user.phone, phone);
    assert.equal(res.body.data.user.phoneVerified, false);
    tokens = res.body.data;

    const again = await api("POST", "/auth/register/customer", { name: "Asha", phone: `0${localPhone}`, password: "first-password" });
    assert.equal(again.status, 409, "the same number in another format is the same account");
  });

  await t.test("sign-in accepts the number in any common format", async () => {
    const res = await api("POST", "/auth/login", { phone: `+91 ${localPhone}`, password: "first-password", app: "customer" });
    assert.equal(res.status, 200);
    const wrongApp = await api("POST", "/auth/login", { phone, password: "first-password", app: "rider" });
    assert.equal(wrongApp.body.error.code, "WRONG_APP");
  });

  await t.test("a refresh token works once; reusing it signs the session out", async () => {
    const renewed = await api("POST", "/auth/refresh", { refreshToken: tokens.refreshToken });
    assert.equal(renewed.status, 200);
    assert.notEqual(renewed.body.data.refreshToken, tokens.refreshToken);
    assert.equal((await api("GET", "/auth/me", undefined, renewed.body.data.accessToken)).status, 200);

    const replayed = await api("POST", "/auth/refresh", { refreshToken: tokens.refreshToken });
    assert.equal(replayed.status, 401);
    assert.equal(replayed.body.error.code, "INVALID_REFRESH_TOKEN");
    assert.equal((await api("GET", "/auth/me", undefined, renewed.body.data.accessToken)).status, 401, "the whole session ended");
    assert.equal((await api("POST", "/auth/refresh", { refreshToken: renewed.body.data.refreshToken })).status, 401);
  });

  await t.test("devices can be listed and signed out", async () => {
    const a = (await api("POST", "/auth/login", { phone, password: "first-password", app: "customer" })).body.data;
    const b = (await api("POST", "/auth/login", { phone, password: "first-password", app: "customer" })).body.data;
    const list = await api("GET", "/auth/sessions", undefined, a.accessToken);
    assert.equal(list.status, 200);
    assert.ok(list.body.data.length >= 2);
    const current = list.body.data.find((s) => s.isCurrent);
    const other = list.body.data.find((s) => !s.isCurrent);
    assert.ok(current && other);

    assert.equal((await api("DELETE", `/auth/sessions/${other.id}`, undefined, a.accessToken)).status, 200);
    assert.equal((await api("POST", "/auth/logout", undefined, a.accessToken)).status, 200);
    assert.equal((await api("GET", "/auth/me", undefined, a.accessToken)).status, 401, "signed out at once");

    const c = (await api("POST", "/auth/login", { phone, password: "first-password", app: "customer" })).body.data;
    const all = await api("POST", "/auth/logout-all", undefined, c.accessToken);
    assert.ok(all.body.data.sessionsEnded >= 1);
    assert.equal((await api("GET", "/auth/me", undefined, b.accessToken)).status, 401);
  });

  await t.test("changing the password signs other devices out", async () => {
    const a = (await api("POST", "/auth/login", { phone, password: "first-password", app: "customer" })).body.data;
    const b = (await api("POST", "/auth/login", { phone, password: "first-password", app: "customer" })).body.data;
    const wrong = await api("POST", "/auth/password/change", { currentPassword: "nope", newPassword: "second-password" }, a.accessToken);
    assert.equal(wrong.status, 400);
    const ok = await api("POST", "/auth/password/change", { currentPassword: "first-password", newPassword: "second-password" }, a.accessToken);
    assert.equal(ok.status, 200);
    assert.equal((await api("GET", "/auth/me", undefined, a.accessToken)).status, 200, "this device stays signed in");
    assert.equal((await api("GET", "/auth/me", undefined, b.accessToken)).status, 401);
    assert.equal((await api("POST", "/auth/login", { phone, password: "first-password", app: "customer" })).status, 401);

    const profile = await api("PATCH", "/auth/me", { name: "Asha Devi", email: `asha-${suffix}@test.local` }, a.accessToken);
    assert.equal(profile.status, 200);
    assert.equal(profile.body.data.name, "Asha Devi");
  });
});

test("vendor and rider: apply, wait, get approved, get suspended", async (t) => {
  const admin = await signInAdmin();
  const vendorPhone = randomPhone();
  const riderPhone = randomPhone();
  let vendorId;
  let areaId;

  await t.test("a vendor applies with business details and waits for approval", async () => {
    const res = await api("POST", "/auth/register/vendor", {
      name: "Mahesh Gupta",
      phone: vendorPhone,
      password: "vendor-password",
      businessName: `Gupta Kirana ${suffix}`,
      gstin: "09abcde1234f1z5",
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.accessToken, undefined);
    assert.equal(res.body.data.vendor.status, "pending");
    vendorId = res.body.data.vendor.id;

    const early = await api("POST", "/auth/login", { phone: vendorPhone, password: "vendor-password", app: "vendor" });
    assert.equal(early.status, 403);
    assert.equal(early.body.error.code, "ACCOUNT_PENDING");
  });

  await t.test("once approved, the vendor signs in to the vendor app only", async () => {
    const approve = await api("POST", `/admin/vendors/${vendorId}/status`, { status: "active" }, admin.token);
    assert.equal(approve.status, 200);
    const res = await api("POST", "/auth/login", { phone: vendorPhone, password: "vendor-password", app: "vendor" });
    assert.equal(res.status, 200);
    const me = await api("GET", "/auth/me", undefined, res.body.data.accessToken);
    assert.equal(me.body.data.vendor.id, vendorId);
    const stores = await api("GET", "/vendor/stores", undefined, res.body.data.accessToken);
    assert.equal(stores.status, 200);
    assert.deepEqual(stores.body.data, []);

    // Suspension ends the vendor's sessions straight away.
    const suspend = await api("POST", `/admin/vendors/${vendorId}/status`, { status: "suspended", reason: "Test" }, admin.token);
    assert.equal(suspend.status, 200);
    assert.equal((await api("GET", "/auth/me", undefined, res.body.data.accessToken)).status, 401);
    const blocked = await api("POST", "/auth/login", { phone: vendorPhone, password: "vendor-password", app: "vendor" });
    assert.equal(blocked.body.error.code, "ACCOUNT_SUSPENDED");
  });

  await t.test("a rider applies for a town and waits for approval", async () => {
    const area = await api("POST", "/admin/service-areas", { name: `Rider Town ${suffix}`, state: "Uttar Pradesh" }, admin.token);
    areaId = area.body.data.id;
    const res = await api("POST", "/auth/register/rider", {
      name: "Ravi Kumar",
      phone: riderPhone,
      password: "rider-password",
      serviceAreaId: areaId,
      vehicleType: "motorcycle",
      vehicleNumber: "up78 ab 1234",
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.deliveryPartner.status, "pending");
    assert.equal(res.body.data.deliveryPartner.vehicleNumber, "UP78 AB 1234");

    const early = await api("POST", "/auth/login", { phone: riderPhone, password: "rider-password", app: "rider" });
    assert.equal(early.body.error.code, "ACCOUNT_PENDING");

    const pending = await api("GET", `/admin/delivery-partners?status=pending&serviceAreaId=${areaId}`, undefined, admin.token);
    assert.equal(pending.body.meta.total, 1);
  });

  await t.test("an approved rider goes online; suspension takes them offline and out", async () => {
    const pending = await api("GET", `/admin/delivery-partners?serviceAreaId=${areaId}`, undefined, admin.token);
    const riderId = pending.body.data[0].id;
    assert.equal((await api("POST", `/admin/delivery-partners/${riderId}/status`, { status: "active" }, admin.token)).status, 200);

    const session = await api("POST", "/auth/login", { phone: riderPhone, password: "rider-password", app: "rider" });
    assert.equal(session.status, 200);
    const online = await api("PATCH", "/delivery/availability", { isOnline: true }, session.body.data.accessToken);
    assert.equal(online.status, 200);
    assert.equal(online.body.data.isOnline, true);

    const suspend = await api("POST", `/admin/delivery-partners/${riderId}/status`, { status: "suspended", reason: "Test" }, admin.token);
    assert.equal(suspend.status, 200);
    assert.equal(suspend.body.data.isOnline, false);
    assert.equal((await api("GET", "/auth/me", undefined, session.body.data.accessToken)).status, 401);
  });
});

test("codes by SMS: sign in, reset a password, verify a phone", async (t) => {
  env.otp.provider = "console";
  const phone = randomPhone();
  const created = await api("POST", "/auth/register/customer", { name: "Sunita", phone, password: "otp-user-password" });
  const token = created.body.data.accessToken;
  const lastCode = (purpose) => sentCodes.filter((c) => c.purpose === purpose).at(-1).code;

  await t.test("sign in with a code", async () => {
    const request = await api("POST", "/auth/otp/request", { phone, purpose: "login" });
    assert.equal(request.status, 200);
    const code = lastCode("login");
    const wrongCode = code === "000000" ? "111111" : "000000";
    assert.equal((await api("POST", "/auth/otp/login", { phone, code: wrongCode, app: "customer" })).status, 401);
    const res = await api("POST", "/auth/otp/login", { phone, code, app: "customer" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user.phone, phone);
    assert.equal((await api("POST", "/auth/otp/login", { phone, code, app: "customer" })).status, 401, "a code works once");

    const tooSoon = await api("POST", "/auth/otp/request", { phone, purpose: "login" });
    assert.equal(tooSoon.status, 429, "one code a minute");
  });

  await t.test("an unknown number gets the same answer and no code", async () => {
    const before = sentCodes.length;
    const res = await api("POST", "/auth/otp/request", { phone: randomPhone(), purpose: "login" });
    assert.equal(res.status, 200);
    assert.equal(sentCodes.length, before);
  });

  await t.test("reset a forgotten password; every device is signed out", async () => {
    await api("POST", "/auth/otp/request", { phone, purpose: "password_reset" });
    const res = await api("POST", "/auth/password/reset", { phone, code: lastCode("password_reset"), newPassword: "new-otp-password" });
    assert.equal(res.status, 200);
    assert.equal((await api("GET", "/auth/me", undefined, token)).status, 401);
    assert.equal((await api("POST", "/auth/login", { phone, password: "new-otp-password", app: "customer" })).status, 200);
  });

  await t.test("a code dies after too many wrong tries", async () => {
    const other = randomPhone();
    const user = await api("POST", "/auth/register/customer", { name: "Pooja", phone: other, password: "pooja-password" });
    const otherToken = user.body.data.accessToken;
    assert.equal((await api("POST", "/auth/phone/verify/request", undefined, otherToken)).status, 200);
    const code = lastCode("verify_phone");
    const wrongCode = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < env.otp.maxAttempts; i += 1) {
      assert.equal((await api("POST", "/auth/phone/verify", { code: wrongCode }, otherToken)).status, 400);
    }
    assert.equal((await api("POST", "/auth/phone/verify", { code }, otherToken)).status, 400, "the right code no longer works");
  });
});

test("admin: manage accounts and staff", async (t) => {
  const admin = await signInAdmin();
  const phone = randomPhone();
  const customer = (await api("POST", "/auth/register/customer", { name: "Kiran", phone, password: "kiran-password" })).body.data;

  await t.test("disable and re-enable a customer", async () => {
    assert.equal((await api("POST", `/admin/users/${customer.user.id}/status`, { isActive: false }, admin.token)).status, 400, "needs a reason");
    const off = await api("POST", `/admin/users/${customer.user.id}/status`, { isActive: false, reason: "Fraud check" }, admin.token);
    assert.equal(off.status, 200);
    assert.equal((await api("GET", "/auth/me", undefined, customer.accessToken)).status, 401);
    const blocked = await api("POST", "/auth/login", { phone, password: "kiran-password", app: "customer" });
    assert.equal(blocked.body.error.code, "ACCOUNT_DISABLED");
    assert.equal((await api("POST", `/admin/users/${customer.user.id}/status`, { isActive: true }, admin.token)).status, 200);
    assert.equal((await api("POST", "/auth/login", { phone, password: "kiran-password", app: "customer" })).status, 200);
  });

  await t.test("an admin cannot disable themselves", async () => {
    const res = await api("POST", `/admin/users/${admin.id}/status`, { isActive: false, reason: "x" }, admin.token);
    assert.equal(res.status, 409);
  });

  await t.test("create another admin, who can then sign in", async () => {
    const staffPhone = randomPhone();
    const res = await api("POST", "/admin/users/staff", { name: "Second Admin", phone: staffPhone, password: "staff-password" }, admin.token);
    assert.equal(res.status, 201);
    assert.equal(res.body.data.role, "super_admin");
    const login = await api("POST", "/admin/login", { phone: staffPhone, password: "staff-password" });
    assert.equal(login.status, 200);

    const users = await api("GET", `/admin/users?role=super_admin&search=${encodeURIComponent(staffPhone.slice(-10))}`, undefined, admin.token);
    assert.equal(users.body.meta.total, 1);
    const audit = await api("GET", `/admin/audit-logs?entityId=${res.body.data.id}`, undefined, admin.token);
    assert.equal(audit.body.data[0].action, "user.staff.create");
  });
});
