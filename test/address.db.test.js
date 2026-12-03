// Customer address book against a real database.
// Runs only with RUN_DB_TESTS=1 (npm run test:db); everything is rolled back.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

const assert = require("node:assert/strict");
const { startRolledBackDatabase, startApi, randomPhone } = require("../test-support/db");
const { signAccessToken } = require("../src/utils/jwt");
const app = require("../src/app");

let database;
let server;
let liveZone;
let offZone;
let adminToken;
const suffix = Date.now().toString(36);

before(async () => {
  database = await startRolledBackDatabase();
  const { client } = database;

  // A live town with one live zone and one switched-off zone.
  const area = await client.query(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', FALSE) RETURNING id`,
    [`Address Town ${suffix}`, `address-town-${suffix}`]
  );
  const zone = (name, active) =>
    client.query(
      `INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, is_active)
       VALUES ($1, $2, 'town', 'on_demand', $3) RETURNING id`,
      [area.rows[0].id, name, active]
    );
  liveZone = (await zone("Station Road", true)).rows[0].id;
  offZone = (await zone("Far Colony", false)).rows[0].id;
  await client.query("UPDATE service_areas SET is_active = TRUE WHERE id = $1", [area.rows[0].id]);

  const admin = await client.query(
    `INSERT INTO users (name, phone, password_hash, role, is_active)
     VALUES ('Test admin', $1, 'not-a-real-hash', 'super_admin', TRUE) RETURNING id`,
    [randomPhone()]
  );
  const session = await client.query(
    `INSERT INTO auth_sessions (user_id, refresh_token_hash, app, expires_at)
     VALUES ($1, $2, 'admin', NOW() + INTERVAL '1 day') RETURNING id`,
    [admin.rows[0].id, `address-test-${suffix}`]
  );
  adminToken = signAccessToken({ userId: admin.rows[0].id, sessionId: session.rows[0].id, role: "super_admin" });

  server = await startApi(app);
});

after(async () => {
  if (server) await server.close();
  if (database) await database.rollback();
});

async function signUp(name) {
  const res = await server.api("POST", "/auth/register/customer", {
    name,
    phone: randomPhone(),
    password: "customer-password",
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

test("customer address book", async (t) => {
  const asha = await signUp("Asha");
  const api = (method, path, body) => server.api(method, path, body, asha.accessToken);
  let home;
  let shop;

  await t.test("the first address is the default and uses the customer's name and phone", async () => {
    const res = await api("POST", "/customer/addresses", {
      label: "Home",
      addressLine: "12 Station Road, near the post office",
      zoneId: liveZone,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    home = res.body.data;
    assert.equal(home.isDefault, true);
    assert.equal(home.recipientName, "Asha");
    assert.equal(home.phone, asha.user.phone);
    assert.equal(home.isServiceable, true);
    assert.equal(home.zoneName, "Station Road");
  });

  await t.test("addresses outside a served area are refused", async () => {
    const off = await api("POST", "/customer/addresses", { addressLine: "5 Far Colony lane", zoneId: offZone });
    assert.equal(off.status, 409);
    assert.equal(off.body.error.code, "NOT_SERVICEABLE");

    const unknown = await api("POST", "/customer/addresses", {
      addressLine: "5 Nowhere lane",
      zoneId: "00000000-0000-4000-8000-000000000000",
    });
    assert.equal(unknown.status, 400);

    const extra = await api("POST", "/customer/addresses", { addressLine: "5 Somewhere", zoneId: liveZone, pincode: "209202" });
    assert.equal(extra.status, 400, "unknown fields are rejected");
  });

  await t.test("a new default replaces the old one", async () => {
    const res = await api("POST", "/customer/addresses", {
      label: "Shop",
      recipientName: "Asha (shop)",
      phone: "9876501234",
      addressLine: "Main market, shop 4",
      zoneId: liveZone,
      isDefault: true,
    });
    assert.equal(res.status, 201);
    shop = res.body.data;
    assert.equal(shop.phone, "+919876501234");

    const list = (await api("GET", "/customer/addresses")).body.data;
    assert.equal(list.length, 2);
    assert.equal(list[0].id, shop.id, "the default comes first");
    assert.deepEqual(list.map((a) => a.isDefault), [true, false]);

    const back = await api("POST", `/customer/addresses/${home.id}/default`);
    assert.equal(back.body.data.isDefault, true);
    assert.equal((await api("GET", `/customer/addresses/${shop.id}`)).body.data.isDefault, false);
  });

  await t.test("an address can be edited", async () => {
    const res = await api("PATCH", `/customer/addresses/${shop.id}`, { landmark: "Opposite the temple", label: null });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.landmark, "Opposite the temple");
    assert.equal(res.body.data.label, null);

    const moved = await api("PATCH", `/customer/addresses/${shop.id}`, { zoneId: offZone });
    assert.equal(moved.status, 409, "cannot move to an area that is not served");
  });

  await t.test("other people cannot see or change it", async () => {
    const ravi = await signUp("Ravi");
    const other = (method, path, body) => server.api(method, path, body, ravi.accessToken);
    assert.equal((await other("GET", `/customer/addresses/${home.id}`)).status, 404);
    assert.equal((await other("PATCH", `/customer/addresses/${home.id}`, { landmark: "x" })).status, 404);
    assert.equal((await other("DELETE", `/customer/addresses/${home.id}`)).status, 404);
    assert.deepEqual((await other("GET", "/customer/addresses")).body.data, []);

    assert.equal((await server.api("GET", "/customer/addresses", undefined, null)).status, 401);
    assert.equal((await server.api("GET", "/customer/addresses", undefined, adminToken)).status, 403, "customers only");
  });

  await t.test("support can read a customer's addresses", async () => {
    const res = await server.api("GET", `/admin/users/${asha.user.id}/addresses`, undefined, adminToken);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 2);
    assert.equal((await server.api("GET", `/admin/users/${asha.user.id}/addresses`, undefined, asha.accessToken)).status, 403);
  });

  await t.test("an address shows when its area stops being served", async () => {
    await database.client.query("UPDATE zones SET is_active = FALSE WHERE id = $1", [liveZone]);
    const list = (await api("GET", "/customer/addresses")).body.data;
    assert.ok(list.every((a) => a.isServiceable === false));
    await database.client.query("UPDATE zones SET is_active = TRUE WHERE id = $1", [liveZone]);
  });

  await t.test("deleting the default makes the newest address the default", async () => {
    assert.equal((await api("DELETE", `/customer/addresses/${home.id}`)).status, 200);
    const list = (await api("GET", "/customer/addresses")).body.data;
    assert.equal(list.length, 1);
    assert.equal(list[0].id, shop.id);
    assert.equal(list[0].isDefault, true);
  });
});
