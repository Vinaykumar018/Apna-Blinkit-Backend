// Dispatch, rider pickup and delivery with the delivery code, against a real database.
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

  const signedIn = async (key, role, app) => {
    const userId = await one(
      `INSERT INTO users (name, phone, password_hash, role, is_active)
       VALUES ($1, $2, 'not-a-real-hash', $3, TRUE) RETURNING id`,
      [`Test ${key}`, randomPhone(), role]
    );
    const sessionId = await one(
      `INSERT INTO auth_sessions (user_id, refresh_token_hash, app, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 day') RETURNING id`,
      [userId, `delivery-${key}-${suffix}`, app]
    );
    tokens[key] = signAccessToken({ userId, sessionId, role });
    return userId;
  };
  await signedIn("admin", "super_admin", "admin");
  ids.asha = await signedIn("asha", "customer", "customer");
  const vendorUser = await signedIn("vendor", "vendor", "vendor");
  ids.rider = await signedIn("rider", "delivery_partner", "rider");
  ids.otherRider = await signedIn("otherRider", "delivery_partner", "rider");
  ids.offlineRider = await signedIn("offlineRider", "delivery_partner", "rider");

  const areaId = await one(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', TRUE) RETURNING id`,
    [`Delivery Town ${suffix}`, `delivery-town-${suffix}`]
  );
  const zoneId = await one(
    `INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, is_active)
     VALUES ($1, 'Ward 1', 'town', 'on_demand', TRUE) RETURNING id`,
    [areaId]
  );
  for (const [riderId, online] of [[ids.rider, true], [ids.otherRider, true], [ids.offlineRider, false]]) {
    await client.query(
      `INSERT INTO delivery_partners (user_id, service_area_id, vehicle_type, status, is_online)
       VALUES ($1, $2, 'motorcycle', 'active', $3)`,
      [riderId, areaId, online]
    );
  }

  const vendorId = await one(
    `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
     VALUES ($1, $2, 'Owner', '+919000000003', 'active') RETURNING id`,
    [vendorUser, `Delivery Vendor ${suffix}`]
  );
  ids.store = await one(
    `INSERT INTO stores (source_type, vendor_id, service_area_id, name, address_line, status, is_accepting_orders)
     VALUES ('partner_store', $1, $2, $3, 'Main road', 'active', TRUE) RETURNING id`,
    [vendorId, areaId, `Ramesh Kirana ${suffix}`]
  );
  await client.query("INSERT INTO store_service_zones (store_id, zone_id) VALUES ($1, $2)", [ids.store, zoneId]);
  // Open all day, every day, so the test does not depend on the clock.
  for (let day = 0; day < 7; day++) {
    await client.query(
      "INSERT INTO store_hours (store_id, day_of_week, opens_at, closes_at) VALUES ($1, $2, '00:00', '23:59')",
      [ids.store, day]
    );
  }

  const categoryId = await one(`INSERT INTO categories (name, slug) VALUES ($1, $2) RETURNING id`, [
    `Delivery Staples ${suffix}`,
    `delivery-staples-${suffix}`,
  ]);
  const productId = await one(
    `INSERT INTO products (category_id, name, slug, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
    [categoryId, `Atta ${suffix}`, `atta-${suffix}`]
  );
  const variantId = await one(
    `INSERT INTO product_variants (product_id, name, sku, base_unit, unit_quantity)
     VALUES ($1, '5 kg', $2, 'kg', 5) RETURNING id`,
    [productId, `ATTA-${suffix}`.toUpperCase()]
  );
  ids.atta = await one(
    `INSERT INTO store_listings (store_id, variant_id, price_paise, stock_mode) VALUES ($1, $2, 5000, 'tracked') RETURNING id`,
    [ids.store, variantId]
  );
  ids.address = await one(
    `INSERT INTO customer_addresses (user_id, recipient_name, phone, address_line, zone_id, is_default)
     VALUES ($1, 'Asha', '+919000000009', 'House 4, Ward road', $2, TRUE) RETURNING id`,
    [ids.asha, zoneId]
  );

  Object.assign(env.orders, { deliveryFeePaise: 1000, paymentMethods: ["cod"] });
  Object.assign(env.delivery, { otpMode: "static", staticOtp: "4321", otpMaxAttempts: 3, otpLockMinutes: 15 });

  server = await startApi(app);
  const stock = await server.api(
    "POST",
    `/admin/listings/${ids.atta}/stock-movements`,
    { type: "opening_balance", quantity: 5, reason: "First count" },
    tokens.admin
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
const rider = as("rider");
const otherRider = as("otherRider");
const listing = async () => (await admin("GET", `/admin/listings/${ids.atta}`)).body.data;

test("dispatch, pickup and delivery with the delivery code", async (t) => {
  let checkout;
  let order;
  let task;

  await t.test("placing an order creates one unassigned delivery task", async () => {
    assert.equal((await asha("PUT", `/customer/cart/items/${ids.atta}`, { quantity: 2 })).status, 200);
    const placed = await asha("POST", "/customer/checkout", {
      addressId: ids.address,
      paymentMethod: "cod",
      expectedTotalPaise: 2 * 5000 + 1000,
      idempotencyKey: `delivery-${suffix}`,
    });
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    checkout = placed.body.data;
    [order] = checkout.orders;
    assert.equal(checkout.delivery.status, "unassigned");
    assert.equal(checkout.delivery.otp, "4321", "the customer sees the code to give the rider");

    const tasks = await admin("GET", `/admin/delivery-tasks?search=${checkout.checkoutNumber}`);
    assert.equal(tasks.body.meta.total, 1);
    task = tasks.body.data[0];
    assert.equal(task.status, "unassigned");
    assert.equal(task.stops.length, 1);
    assert.equal(task.stops[0].orderId, order.id);
  });

  await t.test("a rider is assigned only once the shop is ready, and only if online", async () => {
    const early = await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.rider });
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, "NOT_READY");

    for (const step of ["accept", "prepare", "ready"]) {
      const res = await vendor("POST", `/vendor/orders/${order.id}/${step}`, {});
      assert.equal(res.status, 200, `${step}: ${JSON.stringify(res.body)}`);
    }

    assert.equal((await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.offlineRider })).status, 409);
    const assigned = await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.rider });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    assert.equal(assigned.body.data.status, "assigned");
  });

  await t.test("only the assigned rider sees and works the task, and never sees the code", async () => {
    assert.equal((await otherRider("POST", `/delivery/tasks/${task.id}/accept`, {})).status, 404);
    assert.equal((await otherRider("GET", "/delivery/assigned")).body.meta.total, 0);

    const mine = await rider("GET", "/delivery/assigned");
    assert.equal(mine.body.meta.total, 1);
    assert.equal(mine.body.data[0].otp, undefined);

    const tooEarly = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: "4321" });
    assert.equal(tooEarly.status, 409, "cannot deliver before collecting");

    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/accept`, {})).status, 200);
    const pickedUp = await rider("POST", `/delivery/tasks/${task.id}/stops/${task.stops[0].id}/pickup`, {});
    assert.equal(pickedUp.status, 200, JSON.stringify(pickedUp.body));
    assert.equal(pickedUp.body.data.status, "out_for_delivery");
    assert.equal((await vendor("GET", `/vendor/orders/${order.id}`)).body.data.status, "out_for_delivery");
  });

  await t.test("wrong codes are counted and lock the task", async () => {
    const wrong = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: "0000" });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.code, "INVALID_OTP");
    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: "1111" })).status, 400);

    const third = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: "2222" });
    assert.equal(third.status, 429, "the third wrong code locks the task");
    const locked = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: "4321" });
    assert.equal(locked.status, 429, "even the right code waits for the lock to end");
    assert.equal((await listing()).reserved, 2, "nothing was delivered");

    // The lock ends after DELIVERY_OTP_LOCK_MINUTES.
    await database.client.query(
      "UPDATE delivery_tasks SET otp_locked_until = NOW() - INTERVAL '1 minute' WHERE id = $1",
      [task.id]
    );
  });

  await t.test("the right code delivers every shop order and turns held stock into a sale", async () => {
    const delivered = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: "4321" });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    assert.equal(delivered.body.data.status, "delivered");
    assert.equal(delivered.body.data.proofMethod, "otp_static");

    const detail = (await admin("GET", `/admin/orders/${order.id}`)).body.data;
    assert.equal(detail.status, "delivered");
    assert.equal(detail.history.at(-1).toStatus, "delivered");

    const atta = await listing();
    assert.equal(atta.onHand, 3);
    assert.equal(atta.reserved, 0);
    const sales = await admin("GET", `/admin/listings/${ids.atta}/stock-movements?type=sale_deduction`);
    assert.equal(sales.body.data.length, 1);
    assert.equal(sales.body.data[0].onHandChange, -2);

    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: "4321" })).status, 409);

    const mine = (await asha("GET", `/customer/orders/${checkout.id}`)).body.data;
    assert.equal(mine.delivery.status, "delivered");
    assert.equal(mine.delivery.otp, null, "the code is hidden once delivered");
  });
});
