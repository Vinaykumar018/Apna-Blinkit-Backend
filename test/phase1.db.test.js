// End-to-end Phase 1 flow against a real PostgreSQL database.
//
// Runs only with RUN_DB_TESTS=1 (npm run test:db), using DATABASE_URL from
// .env. Everything happens inside one transaction that is rolled back at the
// end, so the database is left exactly as it was. Never point it at production.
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
let adminToken;
let vendorUserId;
let customerUserId;
const suffix = Date.now().toString(36);

before(async () => {
  database = await startRolledBackDatabase();
  const { client } = database;

  const insertUser = async (role, isActive) =>
    (
      await client.query(
        `INSERT INTO users (name, phone, password_hash, role, is_active)
         VALUES ($1, $2, 'not-a-real-hash', $3, $4) RETURNING id`,
        [`Test ${role}`, randomPhone(), role, isActive]
      )
    ).rows[0].id;

  // A signed-in Super Admin: a user plus a session row.
  const adminId = await insertUser("super_admin", true);
  const session = await client.query(
    `INSERT INTO auth_sessions (user_id, refresh_token_hash, app, expires_at)
     VALUES ($1, $2, 'admin', NOW() + INTERVAL '1 day') RETURNING id`,
    [adminId, `test-${suffix}`]
  );
  adminToken = signAccessToken({ userId: adminId, sessionId: session.rows[0].id, role: "super_admin" });
  vendorUserId = await insertUser("vendor", false);
  customerUserId = await insertUser("customer", true);

  server = await startApi(app);
});

after(async () => {
  if (server) await server.close();
  if (database) await database.rollback();
});

function api(method, path, body, token = adminToken) {
  return server.api(method, path, body, token);
}

test("Phase 1: configure a town, onboard a vendor and open a store", async (t) => {
  let area;
  let townZone;
  let villageZone;
  let vendor;
  let store;

  await t.test("a new service area starts switched off", async () => {
    const res = await api("POST", "/admin/service-areas", { name: `Test Town ${suffix}`, state: "Uttar Pradesh" });
    assert.equal(res.status, 201);
    area = res.body.data;
    assert.equal(area.isActive, false);
    assert.equal(area.slug, `test-town-${suffix}`);

    const duplicate = await api("POST", "/admin/service-areas", { name: `Test Town ${suffix}`, state: "Uttar Pradesh" });
    assert.equal(duplicate.status, 409);
  });

  await t.test("a service area cannot go live without an active zone", async () => {
    const res = await api("PATCH", `/admin/service-areas/${area.id}`, { isActive: true });
    assert.equal(res.status, 409);
  });

  await t.test("zones default to on-demand in town and scheduled in villages", async () => {
    const town = await api("POST", `/admin/service-areas/${area.id}/zones`, { name: "Ward 1", zoneType: "town", pincode: "209202" });
    const village = await api("POST", `/admin/service-areas/${area.id}/zones`, { name: "Village A", zoneType: "village" });
    assert.equal(town.status, 201);
    assert.equal(town.body.data.deliveryMode, "on_demand");
    assert.equal(village.body.data.deliveryMode, "scheduled");
    townZone = town.body.data;
    villageZone = village.body.data;
  });

  await t.test("the town goes live once a zone is on, and keeps one zone on", async () => {
    assert.equal((await api("PATCH", `/admin/zones/${townZone.id}`, { isActive: true })).status, 200);
    const live = await api("PATCH", `/admin/service-areas/${area.id}`, { isActive: true });
    assert.equal(live.status, 200);
    assert.equal(live.body.data.isActive, true);
    assert.equal((await api("PATCH", `/admin/zones/${townZone.id}`, { isActive: false })).status, 409);

    const publicList = await api("GET", "/service-areas", undefined, null);
    const listed = publicList.body.data.find((a) => a.id === area.id);
    assert.ok(listed, "the live town is public");
    assert.deepEqual(listed.zones.map((z) => z.name), ["Ward 1"], "only active zones are public");
  });

  await t.test("a vendor must be linked to a vendor account", async () => {
    const wrong = await api("POST", "/admin/vendors", {
      businessName: "Wrong", ownerName: "X", phone: "9000000000", userId: customerUserId,
    });
    assert.equal(wrong.status, 400);

    const res = await api("POST", "/admin/vendors", {
      businessName: `Sharma General Store ${suffix}`,
      ownerName: "R. Sharma",
      phone: "9876543210",
      gstin: "09abcde1234f1z5",
      userId: vendorUserId,
    });
    assert.equal(res.status, 201);
    vendor = res.body.data;
    assert.equal(vendor.status, "pending");
    assert.equal(vendor.gstin, "09ABCDE1234F1Z5");
  });

  await t.test("hubs have no vendor and partner stores need one", async () => {
    const hubWithVendor = await api("POST", "/admin/stores", {
      sourceType: "hub", vendorId: vendor.id, serviceAreaId: area.id, name: "Hub", addressLine: "Main road",
    });
    assert.equal(hubWithVendor.status, 400);
    const storeWithoutVendor = await api("POST", "/admin/stores", {
      sourceType: "partner_store", serviceAreaId: area.id, name: "Shop", addressLine: "Main road",
    });
    assert.equal(storeWithoutVendor.status, 400);

    const hub = await api("POST", "/admin/stores", {
      sourceType: "hub", serviceAreaId: area.id, name: `Hub ${suffix}`, addressLine: "Near bus stand",
    });
    assert.equal(hub.status, 201);
    assert.equal(hub.body.data.vendorId, null);

    const res = await api("POST", "/admin/stores", {
      sourceType: "partner_store",
      vendorId: vendor.id,
      serviceAreaId: area.id,
      name: `Sharma Store ${suffix}`,
      addressLine: "Station road",
    });
    assert.equal(res.status, 201);
    store = res.body.data;
    assert.equal(store.status, "pending");
    assert.equal(store.isAcceptingOrders, false);
  });

  await t.test("a store lists everything missing before it can go live", async () => {
    const res = await api("POST", `/admin/stores/${store.id}/status`, { status: "active" });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "NOT_READY");
    assert.deepEqual(res.body.error.fields.map((f) => f.field).sort(), ["hours", "location", "vendor", "zones"]);
  });

  await t.test("zones must be in the store's own town", async () => {
    const other = await api("POST", "/admin/service-areas", { name: `Other Town ${suffix}`, state: "Uttar Pradesh" });
    const otherZone = await api("POST", `/admin/service-areas/${other.body.data.id}/zones`, { name: "Ward 9", zoneType: "town" });
    const wrong = await api("PUT", `/admin/stores/${store.id}/zones`, { zoneIds: [otherZone.body.data.id] });
    assert.equal(wrong.status, 400);

    const res = await api("PUT", `/admin/stores/${store.id}/zones`, { zoneIds: [townZone.id, villageZone.id] });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.zones.length, 2);
  });

  await t.test("opening hours are checked and saved", async () => {
    const backwards = await api("PUT", `/admin/stores/${store.id}/hours`, {
      hours: [{ dayOfWeek: 1, opensAt: "21:00", closesAt: "08:00" }],
    });
    assert.equal(backwards.status, 400);

    const hours = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, opensAt: "07:00", closesAt: "21:30" }));
    const res = await api("PUT", `/admin/stores/${store.id}/hours`, { hours });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.hours[0], { dayOfWeek: 0, opensAt: "07:00", closesAt: "21:30" });

    const located = await api("PATCH", `/admin/stores/${store.id}`, { latitude: 26.8634, longitude: 80.0716 });
    assert.equal(located.status, 200);
    assert.equal(located.body.data.latitude, 26.8634);
  });

  await t.test("approving the vendor turns on its sign-in", async () => {
    assert.equal((await api("POST", `/admin/vendors/${vendor.id}/status`, { status: "suspended", reason: "x" })).status, 409);
    assert.equal((await api("POST", `/admin/vendors/${vendor.id}/status`, { status: "rejected" })).status, 400);

    const res = await api("POST", `/admin/vendors/${vendor.id}/status`, { status: "active" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.userIsActive, true);
  });

  await t.test("the ready store goes live and takes orders", async () => {
    const live = await api("POST", `/admin/stores/${store.id}/status`, { status: "active" });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    const accepting = await api("PATCH", `/admin/stores/${store.id}/accepting`, { isAcceptingOrders: true });
    assert.equal(accepting.status, 200);

    const empty = await api("GET", `/stores?zoneId=${townZone.id}`, undefined, null);
    assert.ok(!empty.body.data.some((s) => s.id === store.id), "a shop with nothing to sell is not shown");

    // One item on the shelf (the catalogue itself is covered in catalogue-browse.db.test.js).
    const { client } = database;
    const one = async (sql, params) => (await client.query(sql, params)).rows[0].id;
    const categoryId = await one("INSERT INTO categories (name, slug) VALUES ($1, $2) RETURNING id", [
      `P1 Dairy ${suffix}`, `p1-dairy-${suffix}`,
    ]);
    const productId = await one(
      "INSERT INTO products (category_id, name, slug, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id",
      [categoryId, `P1 Milk ${suffix}`, `p1-milk-${suffix}`]
    );
    const variantId = await one(
      "INSERT INTO product_variants (product_id, name, sku, base_unit, unit_quantity) VALUES ($1, '500 ml', $2, 'ml', 500) RETURNING id",
      [productId, `P1MILK-${suffix}`.toUpperCase()]
    );
    await client.query("INSERT INTO store_listings (store_id, variant_id, price_paise) VALUES ($1, $2, 2800)", [
      store.id, variantId,
    ]);

    const publicStores = await api("GET", `/stores?zoneId=${townZone.id}`, undefined, null);
    const listed = publicStores.body.data.find((s) => s.id === store.id);
    assert.ok(listed, "customers in the zone see the store");
    assert.equal(listed.isAcceptingOrders, true);
    assert.equal(typeof listed.isOpenNow, "boolean");
    assert.equal(listed.itemCount, 1);

    const inactiveZone = await api("GET", `/stores?zoneId=${villageZone.id}`, undefined, null);
    assert.equal(inactiveZone.status, 409, "a switched-off zone is not served");
    assert.equal(inactiveZone.body.error.code, "NOT_SERVICEABLE");
  });

  await t.test("suspending the vendor stops its stores and its sign-in", async () => {
    const res = await api("POST", `/admin/vendors/${vendor.id}/status`, { status: "suspended", reason: "Repeated late orders" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.userIsActive, false);

    const after = await api("GET", `/admin/stores/${store.id}`);
    assert.equal(after.body.data.isAcceptingOrders, false);
    assert.equal((await api("PATCH", `/admin/stores/${store.id}/accepting`, { isAcceptingOrders: true })).status, 409);
  });

  await t.test("closing a store needs a reason and is final", async () => {
    assert.equal((await api("POST", `/admin/stores/${store.id}/status`, { status: "closed" })).status, 400);
    const closed = await api("POST", `/admin/stores/${store.id}/status`, { status: "closed", reason: "Shop shut down" });
    assert.equal(closed.status, 200);
    assert.equal((await api("POST", `/admin/stores/${store.id}/status`, { status: "active" })).status, 409);
  });

  await t.test("every change is in the audit log with who made it", async () => {
    const res = await api("GET", `/admin/audit-logs?entityId=${store.id}&pageSize=50`);
    assert.equal(res.status, 200);
    const actions = res.body.data.map((entry) => entry.action);
    for (const action of ["store.create", "store.zones", "store.hours", "store.status.active", "store.accepting", "store.status.closed"]) {
      assert.ok(actions.includes(action), `${action} is logged`);
    }
    assert.ok(res.body.data.every((entry) => entry.actorRole === "super_admin"));
    const closedEntry = res.body.data.find((entry) => entry.action === "store.status.closed");
    assert.equal(closedEntry.afterData.reason, "Shop shut down");
  });

  await t.test("lists are paginated and searchable", async () => {
    const res = await api("GET", `/admin/vendors?search=${encodeURIComponent(`Sharma General Store ${suffix}`)}&pageSize=5`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 1);
    assert.deepEqual(res.body.meta, { page: 1, pageSize: 5, total: 1, totalPages: 1 });

    const stores = await api("GET", `/admin/stores?serviceAreaId=${area.id}&sourceType=hub`);
    assert.equal(stores.body.meta.total, 1);
  });

  await t.test("the admin panel lists every zone and sees store set-up at a glance", async () => {
    const zones = await api("GET", `/admin/zones?serviceAreaId=${area.id}&zoneType=village`);
    assert.equal(zones.status, 200);
    assert.equal(zones.body.meta.total, 1);
    assert.equal(zones.body.data[0].id, villageZone.id);
    assert.equal(zones.body.data[0].serviceAreaName, area.name);
    assert.equal((await api("GET", `/admin/zones?isActive=true&search=${encodeURIComponent(area.name)}`)).body.meta.total, 1);

    const one = await api("GET", `/admin/zones/${townZone.id}`);
    assert.equal(one.body.data.serviceAreaName, area.name);

    const listed = (await api("GET", `/admin/stores?serviceAreaId=${area.id}&sourceType=partner_store`)).body.data;
    const row = listed.find((s) => s.id === store.id);
    assert.ok(row.zoneNames.split(", ").includes(townZone.name), row.zoneNames);
    assert.ok(row.openDays > 0);

    const dashboard = await api("GET", "/admin/dashboard");
    for (const key of ["pendingVendors", "pendingRiders", "pendingStores", "ordersAwaitingRider", "vendorsWithoutStore", "todayOrders", "todayItemsValuePaise"]) {
      assert.equal(typeof dashboard.body.data[key], "number", key);
    }

    const report = (await api("GET", "/admin/reports?days=3")).body.data;
    assert.equal(report.days, 3);
    assert.equal(report.daily.length, 3);
    for (const key of ["orders", "delivered", "cancelled", "itemsValuePaise", "customers"]) {
      assert.equal(typeof report.totals[key], "number", key);
    }
    assert.equal((await api("GET", "/admin/reports?days=91")).status, 400);
  });
});
