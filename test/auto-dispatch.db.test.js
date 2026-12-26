// Automatic rider assignment (D-035), against a real database.
// Runs only with RUN_DB_TESTS=1; everything is rolled back.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

const assert = require("node:assert/strict");
const { startRolledBackDatabase, startApi, randomPhone } = require("../test-support/db");
const { signAccessToken } = require("../src/utils/jwt");
const env = require("../src/config/env");
const app = require("../src/app");
const { autoDispatch } = require("../src/modules/delivery/delivery.service");

let database;
let server;
const tokens = {};
const ids = {};
const suffix = Date.now().toString(36);
const savedOrders = { ...env.orders };
const savedDelivery = { ...env.delivery };

before(async () => {
  database = await startRolledBackDatabase();
  const { client } = database;
  const one = async (sql, params) => (await client.query(sql, params)).rows[0].id;

  const signedIn = async (key, role, appName) => {
    const userId = await one(
      `INSERT INTO users (name, phone, password_hash, role, is_active)
       VALUES ($1, $2, 'not-a-real-hash', $3, TRUE) RETURNING id`,
      [`Auto ${key}`, randomPhone(), role]
    );
    const sessionId = await one(
      `INSERT INTO auth_sessions (user_id, refresh_token_hash, app, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 day') RETURNING id`,
      [userId, `auto-${key}-${suffix}`, appName]
    );
    tokens[key] = signAccessToken({ userId, sessionId, role });
    return userId;
  };
  await signedIn("admin", "super_admin", "admin");
  ids.asha = await signedIn("asha", "customer", "customer");
  const vendorUser = await signedIn("vendor", "vendor", "vendor");
  // Created in this order, so with no deliveries yet "first" wins the longest-idle tie.
  ids.first = await signedIn("first", "delivery_partner", "rider");
  ids.second = await signedIn("second", "delivery_partner", "rider");
  ids.closedApp = await signedIn("closedApp", "delivery_partner", "rider");
  ids.offline = await signedIn("offline", "delivery_partner", "rider");

  const areaId = await one(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', TRUE) RETURNING id`,
    [`Auto Town ${suffix}`, `auto-town-${suffix}`]
  );
  const zoneId = await one(
    `INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, is_active)
     VALUES ($1, 'Ward 1', 'town', 'on_demand', TRUE) RETURNING id`,
    [areaId]
  );
  for (const [riderId, online, seen] of [
    [ids.first, true, null],
    [ids.second, true, null],
    [ids.closedApp, true, "NOW() - INTERVAL '1 hour'"],
    [ids.offline, false, "NOW()"],
  ]) {
    await client.query(
      `INSERT INTO delivery_partners (user_id, service_area_id, vehicle_type, status, is_online, last_seen_at, created_at)
       VALUES ($1, $2, 'motorcycle', 'active', $3, ${seen ?? "NULL"}, clock_timestamp())`,
      [riderId, areaId, online]
    );
  }

  const vendorId = await one(
    `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
     VALUES ($1, $2, 'Owner', '+919000000003', 'active') RETURNING id`,
    [vendorUser, `Auto Vendor ${suffix}`]
  );
  const storeId = await one(
    `INSERT INTO stores (source_type, vendor_id, service_area_id, name, address_line, status, is_accepting_orders)
     VALUES ('partner_store', $1, $2, $3, 'Main road', 'active', TRUE) RETURNING id`,
    [vendorId, areaId, `Auto Kirana ${suffix}`]
  );
  await client.query("INSERT INTO store_service_zones (store_id, zone_id) VALUES ($1, $2)", [storeId, zoneId]);
  for (let day = 0; day < 7; day++) {
    await client.query(
      "INSERT INTO store_hours (store_id, day_of_week, opens_at, closes_at) VALUES ($1, $2, '00:00', '23:59')",
      [storeId, day]
    );
  }
  const categoryId = await one(`INSERT INTO categories (name, slug) VALUES ($1, $2) RETURNING id`, [
    `Auto Staples ${suffix}`, `auto-staples-${suffix}`,
  ]);
  const productId = await one(
    `INSERT INTO products (category_id, name, slug, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
    [categoryId, `Rice ${suffix}`, `rice-${suffix}`]
  );
  const variantId = await one(
    `INSERT INTO product_variants (product_id, name, sku, base_unit, unit_quantity)
     VALUES ($1, '1 kg', $2, 'kg', 1) RETURNING id`,
    [productId, `RICE-${suffix}`.toUpperCase()]
  );
  ids.rice = await one(
    `INSERT INTO store_listings (store_id, variant_id, price_paise, stock_mode) VALUES ($1, $2, 5000, 'tracked') RETURNING id`,
    [storeId, variantId]
  );
  ids.address = await one(
    `INSERT INTO customer_addresses (user_id, recipient_name, phone, address_line, zone_id, is_default)
     VALUES ($1, 'Asha', '+919000000009', 'House 4, Ward road', $2, TRUE) RETURNING id`,
    [ids.asha, zoneId]
  );

  Object.assign(env.orders, { deliveryFeePaise: 1000, paymentMethods: ["cod"] });
  Object.assign(env.delivery, {
    otpMode: "per_order", autoDispatch: true, riderSeenMinutes: 3, maxActiveTasksPerRider: 1,
    assignmentTimeoutMinutes: 5,
  });

  server = await startApi(app);
  const stock = await server.api(
    "POST", `/admin/listings/${ids.rice}/stock-movements`,
    { type: "opening_balance", quantity: 5, reason: "First count" }, tokens.admin
  );
  assert.equal(stock.status, 201, JSON.stringify(stock.body));
});

after(async () => {
  Object.assign(env.orders, savedOrders);
  Object.assign(env.delivery, savedDelivery);
  if (server) await server.close();
  if (database) await database.rollback();
});

const as = (who) => (method, path, body) => server.api(method, path, body, tokens[who]);
const admin = as("admin");
const asha = as("asha");
const vendor = as("vendor");

/** Places a one-item order and has the shop pack it, so its task can be dispatched. */
async function packedOrder(key) {
  assert.equal((await asha("PUT", `/customer/cart/items/${ids.rice}`, { quantity: 1 })).status, 200);
  const placed = await asha("POST", "/customer/checkout", {
    addressId: ids.address, paymentMethod: "cod", expectedTotalPaise: 5000 + 1000, idempotencyKey: `auto-${key}-${suffix}`,
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  const checkout = placed.body.data;
  const [order] = checkout.orders;
  for (const step of ["accept", "prepare"]) {
    assert.equal((await vendor("POST", `/vendor/orders/${order.id}/${step}`, {})).status, 200);
  }
  assert.equal((await vendor("PUT", `/vendor/orders/${order.id}/items/${order.items[0].id}/packing`, {
    pickedQuantity: 1, packedQuantity: 1,
  })).status, 200);
  assert.equal((await vendor("POST", `/vendor/orders/${order.id}/ready`, {})).status, 200);
  const task = (await admin("GET", `/admin/delivery-tasks?search=${checkout.checkoutNumber}`)).body.data[0];
  return { checkout, order, taskId: task.id };
}

const taskOf = async (taskId) => (await admin("GET", `/admin/delivery-tasks/${taskId}`)).body.data;
const lapse = (taskId) =>
  database.client.query("UPDATE delivery_tasks SET assigned_at = NOW() - INTERVAL '10 minutes' WHERE id = $1;", [taskId]);
// Rider app requests stamp last_seen_at; give the fire-and-forget write a moment to land.
const openApp = async (who) => {
  assert.equal((await as(who)("GET", "/delivery/assigned?statusGroup=active")).status, 200);
  await database.client.query("SELECT 1;");
};

test("automatic rider assignment (D-035)", async (t) => {
  let firstOrder;
  let secondOrder;

  await t.test("does nothing while switched off", async () => {
    firstOrder = await packedOrder("one");
    env.delivery.autoDispatch = false;
    assert.deepEqual(await autoDispatch(), { recovered: 0, assigned: 0 });
    env.delivery.autoDispatch = true;
    assert.equal((await taskOf(firstOrder.taskId)).status, "unassigned");
  });

  await t.test("skips riders whose app is closed or who are offline", async () => {
    await autoDispatch();
    assert.equal((await taskOf(firstOrder.taskId)).status, "unassigned", "nobody has the app open yet");
    const seen = await database.client.query("SELECT last_seen_at FROM delivery_partners WHERE user_id = $1;", [ids.first]);
    assert.equal(seen.rows[0].last_seen_at, null);
  });

  await t.test("assigns the longest-idle free rider whose app is open", async () => {
    await openApp("first");
    await openApp("second");
    const { assigned } = await autoDispatch();
    assert.ok(assigned >= 1);
    const task = await taskOf(firstOrder.taskId);
    assert.equal(task.status, "assigned");
    assert.equal(task.riderId, ids.first, "both are idle with no deliveries, so the earlier rider wins");
    const history = await database.client.query(
      "SELECT action, actor_id, reason FROM delivery_assignment_history WHERE task_id = $1 ORDER BY created_at;",
      [firstOrder.taskId]
    );
    assert.equal(history.rows.at(-1).action, "assigned");
    assert.equal(history.rows.at(-1).actor_id, null, "no admin made this assignment");
    assert.match(history.rows.at(-1).reason, /Automatic/);
  });

  await t.test("a busy rider is skipped, so the next order goes to the other rider", async () => {
    secondOrder = await packedOrder("two");
    await autoDispatch();
    assert.equal((await taskOf(secondOrder.taskId)).riderId, ids.second);
  });

  await t.test("an unaccepted assignment moves to the next free rider, never back to the same one", async () => {
    // First rider delivers, so they are free again but no longer the longest idle.
    const first = as("first");
    assert.equal((await first("POST", `/delivery/tasks/${firstOrder.taskId}/accept`, {})).status, 200);
    const task = (await first("GET", `/delivery/tasks/${firstOrder.taskId}`)).body.data;
    const pickupCode = (await vendor("GET", `/vendor/orders/${firstOrder.order.id}/pickup-code`)).body.data.pickupCode;
    assert.equal((await first("POST", `/delivery/tasks/${task.id}/stops/${task.stops[0].id}/pickup`, { pickupCode })).status, 200);
    const otp = (await asha("GET", `/customer/orders/${firstOrder.checkout.id}`)).body.data.delivery.otp;
    assert.equal((await first("POST", `/delivery/tasks/${task.id}/deliver`, { otp })).status, 200);

    // The second rider never accepts.
    await lapse(secondOrder.taskId);
    const pass = await autoDispatch();
    assert.ok(pass.recovered >= 1);
    const moved = await taskOf(secondOrder.taskId);
    assert.equal(moved.status, "assigned");
    assert.equal(moved.riderId, ids.first, "the lapsed rider is skipped for this task");
  });

  await t.test("a rider who rejects is not offered the same order again", async () => {
    const rejected = await as("first")("POST", `/delivery/tasks/${secondOrder.taskId}/reject`, { reason: "Tyre puncture" });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    await autoDispatch();
    const task = await taskOf(secondOrder.taskId);
    assert.equal(task.status, "unassigned", "both riders have passed on it; an admin decides");
  });

  await t.test("never overrides a rider an admin assigned", async () => {
    const manual = await admin("POST", `/admin/delivery-tasks/${secondOrder.taskId}/assign`, { riderId: ids.second });
    assert.equal(manual.status, 200, JSON.stringify(manual.body));
    await autoDispatch();
    assert.equal((await taskOf(secondOrder.taskId)).riderId, ids.second);
  });

  await t.test("the dashboard reports automatic mode and reachable riders", async () => {
    const stats = (await admin("GET", "/admin/dashboard")).body.data;
    assert.equal(stats.autoDispatch, 1);
    assert.equal(typeof stats.ridersReachable, "number");
    const rider = async (id) => (await admin("GET", `/admin/delivery-partners/${id}`)).body.data;
    assert.equal((await rider(ids.closedApp)).appOpen, false, "online switch on, but the app is closed");
    assert.equal((await rider(ids.second)).appOpen, true);
  });
});
