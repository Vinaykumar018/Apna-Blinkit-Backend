// Dispatch, rider pickup and delivery with the delivery code, against a real database.
// Runs only with RUN_DB_TESTS=1; everything is rolled back.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { startRolledBackDatabase, startApi, randomPhone } = require("../test-support/db");
const { signAccessToken } = require("../src/utils/jwt");
const env = require("../src/config/env");
const app = require("../src/app");
const { processNextPushDelivery } = require("../src/modules/notification/push.worker");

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
  // 24:00 is the end of the day; 23:59 would leave the shop closed in the last minute.
  for (let day = 0; day < 7; day++) {
    await client.query(
      "INSERT INTO store_hours (store_id, day_of_week, opens_at, closes_at) VALUES ($1, $2, '00:00', '24:00')",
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
  Object.assign(env.delivery, { otpMode: "per_order", otpMaxAttempts: 3, otpLockMinutes: 15 });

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
  let riderDevice;
  const pushToken = `ExpoPushToken[${randomUUID()}]`;

  await t.test("device registration is session scoped and does not echo the token", async () => {
    const vendorDevice = await vendor("PUT", "/notifications/devices", { token: `ExpoPushToken[${randomUUID()}]` });
    assert.equal(vendorDevice.status, 200);
    const device = await rider("PUT", "/notifications/devices", { token: pushToken });
    assert.equal(device.status, 200);
    riderDevice = device.body.data.id;
    assert.deepEqual(Object.keys(device.body.data), ["id"]);
    assert.deepEqual((await rider("PUT", "/notifications/devices", { token: pushToken })).body.data, device.body.data);
    assert.equal((await otherRider("DELETE", `/notifications/devices/${riderDevice}`)).status, 200);
    assert.equal((await asha("GET", "/notifications")).status, 403);
    assert.equal((await rider("PUT", "/notifications/devices", { token: "invalid" })).status, 400);
  });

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
    assert.match(checkout.delivery.otp, /^\d{6}$/, "the customer sees the six-digit delivery code");

    const tasks = await admin("GET", `/admin/delivery-tasks?search=${checkout.checkoutNumber}`);
    assert.equal(tasks.body.meta.total, 1);
    task = tasks.body.data[0];
    assert.equal(task.status, "unassigned");
    assert.equal(task.otp, undefined);
    assert.equal(task.otpCodeHash, undefined);
    assert.equal(task.otpCodeNonce, undefined);
    assert.equal(task.stops.length, 1);
    assert.equal(task.stops[0].orderId, order.id);
    const inbox = (await vendor("GET", "/notifications")).body.data;
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].kind, "vendor_order_created");
    assert.equal(inbox[0].entityId, order.id);
    assert.deepEqual((await rider("GET", "/notifications")).body.data, []);
  });

  await t.test("a rider is assigned only once the shop is ready, and only if online", async () => {
    const early = await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.rider });
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, "NOT_READY");

    for (const step of ["accept", "prepare"]) {
      const res = await vendor("POST", `/vendor/orders/${order.id}/${step}`, {});
      assert.equal(res.status, 200, `${step}: ${JSON.stringify(res.body)}`);
    }
    const packed = await vendor("PUT", `/vendor/orders/${order.id}/items/${order.items[0].id}/packing`, {
      pickedQuantity: 2, packedQuantity: 2,
    });
    assert.equal(packed.status, 200, JSON.stringify(packed.body));
    assert.equal((await vendor("POST", `/vendor/orders/${order.id}/ready`, {})).status, 200);

    assert.equal((await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.offlineRider })).status, 409);
    const assigned = await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.rider });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    assert.equal(assigned.body.data.status, "assigned");
    const inbox = (await rider("GET", "/notifications")).body.data;
    assert.equal(inbox[0].kind, "rider_assignment");
    assert.equal(inbox[0].entityId, task.id);
    assert.deepEqual((await otherRider("GET", "/notifications")).body.data, []);
  });

  await t.test("push skips an outdated order, retries a temporary failure, and checks the rider receipt", async (subtest) => {
    // Restrict the worker to jobs from this test even on a populated development database.
    const targets = [task.id, order.id];
    await database.client.query(
      `UPDATE push_deliveries p SET available_at = statement_timestamp() + INTERVAL '1 day'
       FROM app_notifications n WHERE n.id = p.notification_id AND n.entity_id <> ALL ($1::uuid[]);`,
      [targets]
    );
    const fetch = subtest.mock.method(global, "fetch", async (url, options) => {
      assert.match(url, /^https:\/\/exp\.host\//);
      const payload = JSON.parse(options.body);
      if (url.endsWith("getReceipts")) {
        assert.deepEqual(payload.ids, ["test-push-ticket"]);
        return Response.json({ data: { "test-push-ticket": { status: "ok" } } });
      }
      assert.equal(payload.to, pushToken);
      assert.equal(payload.title, "New delivery assignment");
      assert.deepEqual(Object.keys(payload.data), ["notificationId"]);
      if (fetch.mock.callCount() === 0) return new Response(null, { status: 503 });
      return Response.json({ data: { status: "ok", id: "test-push-ticket" } });
    });
    const advanceRiderJob = () => database.client.query(
      "UPDATE push_deliveries SET available_at = NOW() WHERE device_id = $1;",
      [riderDevice]
    );
    assert.equal(await processNextPushDelivery(), true); // Vendor's order was already accepted.
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(await processNextPushDelivery(), true);
    await advanceRiderJob();
    assert.equal(await processNextPushDelivery(), true);
    await advanceRiderJob();
    assert.equal(await processNextPushDelivery(), true);
    fetch.mock.restore();
    const { rows: [delivery] } = await database.client.query(
      "SELECT status, attempts FROM push_deliveries WHERE device_id = $1;",
      [riderDevice]
    );
    assert.deepEqual(delivery, { status: "provider_accepted", attempts: 2 });
    const summary = await admin("GET", "/admin/notifications/summary");
    assert.equal(summary.status, 200);
    assert.ok(summary.body.data.providerAccepted >= 1);
  });

  await t.test("only the assigned rider sees and works the task, and never sees the code", async () => {
    assert.equal((await otherRider("POST", `/delivery/tasks/${task.id}/accept`, {})).status, 404);
    assert.equal((await otherRider("GET", "/delivery/assigned")).body.meta.total, 0);

    const mine = await rider("GET", "/delivery/assigned");
    assert.equal(mine.body.meta.total, 1);
    assert.equal(mine.body.data[0].otp, undefined);

    const tooEarly = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp });
    assert.equal(tooEarly.status, 409, "cannot deliver before collecting");

    const codePath = `/vendor/orders/${order.id}/pickup-code`;
    assert.equal((await vendor("GET", codePath)).status, 409, "rider must accept before revealing the code");
    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/accept`, {})).status, 200);
    const proof = await vendor("GET", codePath);
    assert.equal(proof.status, 200);
    const { pickupCode } = proof.body.data;
    assert.match(pickupCode, /^\d{6}$/);
    const stopId = task.stops[0].id;
    const pickupPath = `/delivery/tasks/${task.id}/stops/${stopId}/pickup`;
    assert.equal((await otherRider("POST", pickupPath, { pickupCode })).status, 404);
    const handoverDelay = await rider("POST", `/delivery/tasks/${task.id}/exceptions`, {
      clientReportId: randomUUID(), reason: "store_handover_delay",
    });
    assert.equal(handoverDelay.status, 201);
    const pausedPickup = await rider("POST", pickupPath, { pickupCode });
    assert.equal(pausedPickup.status, 409);
    assert.equal(pausedPickup.body.error.code, "DELIVERY_EXCEPTION_OPEN");
    assert.equal((await admin("POST", `/admin/delivery-tasks/${task.id}/exceptions/${handoverDelay.body.data.id}/resume`, {
      note: "Store confirmed the package is ready",
    })).status, 200);
    const assigned = (await rider("GET", "/delivery/assigned")).body.data[0];
    assert.equal(assigned.stops[0].pickupCode, undefined);
    assert.equal(assigned.stops[0].pickupNonce, undefined);
    const badCode = pickupCode === "000000" ? "000001" : "000000";
    const wrong = await rider("POST", pickupPath, { pickupCode: badCode });
    assert.equal(wrong.body.error.code, "INVALID_PICKUP_CODE");
    assert.equal((await rider("POST", pickupPath, { pickupCode: badCode })).status, 400);
    assert.equal((await rider("POST", pickupPath, { pickupCode: badCode })).status, 429);
    assert.equal((await rider("POST", pickupPath, { pickupCode })).status, 429, "the lock survives wrong-code responses");
    await database.client.query(
      "UPDATE delivery_stops SET pickup_locked_until = NOW() - INTERVAL '1 minute' WHERE id = $1", [stopId]
    );
    const pickedUp = await rider("POST", pickupPath, { pickupCode });
    assert.equal(pickedUp.status, 200, JSON.stringify(pickedUp.body));
    assert.equal(pickedUp.body.data.status, "out_for_delivery");
    assert.ok(pickedUp.body.data.stops[0].pickupVerifiedAt);
    assert.equal((await rider("POST", pickupPath, { pickupCode })).status, 409);
    assert.equal((await vendor("GET", codePath)).status, 409);
    assert.equal((await vendor("GET", `/vendor/orders/${order.id}`)).body.data.status, "out_for_delivery");
  });

  await t.test("an assigned rider can report and an admin can resume without changing cash or stock", async () => {
    const path = `/delivery/tasks/${task.id}/exceptions`;
    const request = {
      clientReportId: randomUUID(), reason: "customer_unreachable", notes: "Called twice at the destination",
    };
    assert.equal((await otherRider("POST", path, request)).status, 404);
    const original = await rider("POST", path, request);
    assert.equal(original.status, 201, JSON.stringify(original.body));
    const exception = original.body.data;
    assert.equal(exception.reportedBy, ids.rider);
    assert.equal(exception.taskStatusAtReport, "out_for_delivery");
    assert.equal(exception.resolvedAt, null);
    const replay = await rider("POST", path, request);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.id, exception.id);
    assert.equal((await rider("POST", path, { ...request, reason: "incorrect_address" })).status, 409);
    const duplicate = await rider("POST", path, { ...request, clientReportId: randomUUID() });
    assert.equal(duplicate.body.error.code, "DELIVERY_EXCEPTION_OPEN");
    assert.equal((await rider("GET", "/admin/delivery-tasks/exceptions")).status, 403);
    const queue = await admin("GET", `/admin/delivery-tasks/exceptions?taskId=${task.id}`);
    assert.deepEqual(queue.body.data.map((row) => row.id), [exception.id]);
    const riderTasks = await rider("GET", "/delivery/assigned");
    assert.equal(riderTasks.body.data[0].openExceptionId, exception.id);
    const blocked = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "DELIVERY_EXCEPTION_OPEN");
    assert.equal((await listing()).reserved, 2);
    const current = (await asha("GET", `/customer/orders/${checkout.id}`)).body.data;
    assert.equal(current.paymentStatus, "pending");
    assert.equal(current.currentTotalPaise, checkout.totalPaise);

    const resumePath = `/admin/delivery-tasks/${task.id}/exceptions/${exception.id}/resume`;
    const resolution = { note: "Customer reached and available at the delivery address" };
    assert.equal((await rider("POST", resumePath, resolution)).status, 403);
    const resolved = await admin("POST", resumePath, resolution);
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.data.resolution, "resume");
    const retry = await admin("POST", resumePath, resolution);
    assert.equal(retry.body.data.resolvedAt, resolved.body.data.resolvedAt);
    assert.equal((await rider("POST", path, request)).body.data.resolvedAt, resolved.body.data.resolvedAt);
    assert.deepEqual((await admin("GET", `/admin/delivery-tasks/exceptions?taskId=${task.id}`)).body.data, []);
    const history = await admin("GET", `/admin/delivery-tasks/exceptions?taskId=${task.id}&status=resolved`);
    assert.ok(history.body.data.some((row) => row.id === exception.id));
  });

  await t.test("wrong codes are counted and lock the task", async () => {
    const wrongCodes = ["000000", "111111", "222222", "333333"].filter((code) => code !== checkout.delivery.otp);
    const wrong = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: wrongCodes[0] });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.code, "INVALID_OTP");
    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: wrongCodes[1] })).status, 400);

    const third = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: wrongCodes[2] });
    assert.equal(third.status, 429, "the third wrong code locks the task");
    const locked = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp });
    assert.equal(locked.status, 429, "even the right code waits for the lock to end");
    assert.equal((await listing()).reserved, 2, "nothing was delivered");

    // The lock ends after DELIVERY_OTP_LOCK_MINUTES.
    await database.client.query(
      "UPDATE delivery_tasks SET otp_locked_until = NOW() - INTERVAL '1 minute' WHERE id = $1",
      [task.id]
    );
  });

  await t.test("the right code delivers every shop order and turns held stock into a sale", async () => {
    const delivered = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    assert.equal(delivered.body.data.status, "delivered");
    assert.equal(delivered.body.data.proofMethod, "otp");

    const detail = (await admin("GET", `/admin/orders/${order.id}`)).body.data;
    assert.equal(detail.status, "delivered");
    assert.equal(detail.history.at(-1).toStatus, "delivered");

    const atta = await listing();
    assert.equal(atta.onHand, 3);
    assert.equal(atta.reserved, 0);
    const sales = await admin("GET", `/admin/listings/${ids.atta}/stock-movements?type=sale_deduction`);
    assert.equal(sales.body.data.length, 1);
    assert.equal(sales.body.data[0].onHandChange, -2);

    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp })).status, 409);

    const mine = (await asha("GET", `/customer/orders/${checkout.id}`)).body.data;
    assert.equal(mine.delivery.status, "delivered");
    assert.equal(mine.delivery.otp, null, "the code is hidden once delivered");
    assert.equal(mine.paymentStatus, "paid", "cash on delivery is paid once delivered (D-034)");
    const terminalReport = await rider("POST", `/delivery/tasks/${task.id}/exceptions`, {
      clientReportId: randomUUID(), reason: "customer_unreachable",
    });
    assert.equal(terminalReport.status, 409);
  });

  await t.test("a confirmed physical return releases sellable stock, writes off losses, and leaves cash separate", async () => {
    assert.equal((await asha("PUT", `/customer/cart/items/${ids.atta}`, { quantity: 3 })).status, 200);
    const placed = await asha("POST", "/customer/checkout", {
      addressId: ids.address, paymentMethod: "cod", expectedTotalPaise: 16000, idempotencyKey: `return-${suffix}`,
    });
    assert.equal(placed.status, 201);
    const returnedCheckout = placed.body.data;
    const [returnedOrder] = returnedCheckout.orders;
    const [item] = returnedOrder.items;
    for (const step of ["accept", "prepare"]) {
      assert.equal((await vendor("POST", `/vendor/orders/${returnedOrder.id}/${step}`, {})).status, 200);
    }
    assert.equal((await vendor("PUT", `/vendor/orders/${returnedOrder.id}/items/${item.id}/packing`, {
      pickedQuantity: 3, packedQuantity: 3,
    })).status, 200);
    assert.equal((await vendor("POST", `/vendor/orders/${returnedOrder.id}/ready`, {})).status, 200);
    const tasks = await admin("GET", `/admin/delivery-tasks?search=${returnedCheckout.checkoutNumber}`);
    const [returnTask] = tasks.body.data;
    assert.equal((await admin("POST", `/admin/delivery-tasks/${returnTask.id}/assign`, { riderId: ids.rider })).status, 200);
    assert.equal((await rider("POST", `/delivery/tasks/${returnTask.id}/accept`, {})).status, 200);
    const proof = (await vendor("GET", `/vendor/orders/${returnedOrder.id}/pickup-code`)).body.data;
    assert.equal((await rider("POST", `/delivery/tasks/${returnTask.id}/stops/${proof.stopId}/pickup`, {
      pickupCode: proof.pickupCode,
    })).status, 200);
    const report = await rider("POST", `/delivery/tasks/${returnTask.id}/exceptions`, {
      clientReportId: randomUUID(), reason: "customer_refused",
    });
    assert.equal(report.status, 201);
    const exception = report.body.data;
    const path = `/admin/delivery-tasks/${returnTask.id}/exceptions/${exception.id}`;
    assert.equal((await rider("GET", `${path}/return`)).status, 403);
    const preview = (await admin("GET", `${path}/return`)).body.data;
    assert.equal(preview.pickedItems[0].orderItemId, item.id);
    const inspection = { note: "One sellable pack returned, one damaged, one missing",
      items: [{ orderItemId: item.id, sellableQuantity: 1, damagedQuantity: 1, missingQuantity: 1 }] };
    assert.equal((await admin("PUT", `${path}/return`, { ...inspection, items: [] })).status, 400);
    assert.equal((await listing()).reserved, 3);
    assert.equal((await admin("PUT", `${path}/return`, { ...inspection, items: [{ ...inspection.items[0], missingQuantity: 0 }] })).status, 400);
    const result = await admin("PUT", `${path}/return`, inspection);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const retry = await admin("PUT", `${path}/return`, inspection);
    assert.equal(retry.body.data.id, result.body.data.id);
    assert.equal((await admin("PUT", `${path}/return`, { ...inspection, note: "Different inspection note" })).status, 409);
    const stock = await listing();
    assert.equal(stock.onHand, 1);
    assert.equal(stock.reserved, 0);
    const moves = await database.client.query(
      "SELECT movement_type FROM stock_movements WHERE reference_type = 'delivery_return' AND reference_id = $1 ORDER BY movement_type",
      [result.body.data.id]
    );
    assert.deepEqual(moves.rows.map((row) => row.movement_type), ["damage", "manual_adjustment", "reservation_release"]);

    const customerView = (await asha("GET", `/customer/orders/${returnedCheckout.id}`)).body.data;
    assert.equal(customerView.currentTotalPaise, 0);
    assert.equal(customerView.paymentStatus, "pending");
    assert.equal(customerView.delivery.status, "failed");
    assert.equal(customerView.delivery.deliveredAt, null);
    assert.equal(customerView.delivery.otp, null);
    assert.equal(customerView.orders[0].status, "delivery_failed");
    const cash = { amountPaise: 500, note: "Rider reported cash collected before the refusal" };
    const saved = await admin("PUT", `${path}/cod-collected`, cash);
    assert.equal(saved.status, 200);
    assert.equal((await admin("PUT", `${path}/cod-collected`, cash)).body.data.amountPaise, 500);
    assert.equal((await admin("PUT", `${path}/cod-collected`, { ...cash, amountPaise: 0 })).status, 409);
    const detail = (await admin("GET", `${path}/return`)).body.data;
    assert.equal(detail.exception.resolution, "returned");
    assert.equal(detail.cashObservation.amountPaise, 500);
    assert.equal((await asha("GET", `/customer/orders/${returnedCheckout.id}`)).body.data.paymentStatus, "pending");
  });

  await t.test("stale unaccepted assignments recover safely and rider capacity is enforced", async () => {
    env.delivery.assignmentTimeoutMinutes = 5;
    env.delivery.maxActiveTasksPerRider = 1;
    await admin("POST", `/admin/listings/${ids.atta}/stock-movements`, {
      type: "purchase_receipt", quantity: 3, reason: "Recovery test stock",
    });

    async function readyCheckout(key) {
      assert.equal((await asha("PUT", `/customer/cart/items/${ids.atta}`, { quantity: 1 })).status, 200);
      const placed = await asha("POST", "/customer/checkout", {
        addressId: ids.address,
        paymentMethod: "cod",
        expectedTotalPaise: 6000,
        idempotencyKey: `${key}-${suffix}`,
      });
      assert.equal(placed.status, 201, JSON.stringify(placed.body));
      const checkout = placed.body.data;
      const [order] = checkout.orders;
      for (const step of ["accept", "prepare"]) {
        assert.equal((await vendor("POST", `/vendor/orders/${order.id}/${step}`, {})).status, 200);
      }
      const item = order.items[0];
      assert.equal((await vendor("PUT", `/vendor/orders/${order.id}/items/${item.id}/packing`, {
        pickedQuantity: 1, packedQuantity: 1,
      })).status, 200);
      assert.equal((await vendor("POST", `/vendor/orders/${order.id}/ready`, {})).status, 200);
      const tasks = await admin("GET", `/admin/delivery-tasks?search=${checkout.checkoutNumber}`);
      return { checkout, task: tasks.body.data[0] };
    }

    const first = await readyCheckout("recovery-first");
    const second = await readyCheckout("recovery-second");
    assert.equal((await admin("POST", `/admin/delivery-tasks/${first.task.id}/assign`, { riderId: ids.rider })).status, 200);
    const atCapacity = await admin("POST", `/admin/delivery-tasks/${second.task.id}/assign`, { riderId: ids.rider });
    assert.equal(atCapacity.status, 409);
    assert.equal(atCapacity.body.error.code, "RIDER_CAPACITY_REACHED");

    const notStale = await admin("POST", `/admin/delivery-tasks/${first.task.id}/recover-assignment`, {
      reason: "Rider did not accept",
    });
    assert.equal(notStale.status, 409);
    assert.equal(notStale.body.error.code, "ASSIGNMENT_NOT_RECOVERABLE");
    await database.client.query(
      "UPDATE delivery_tasks SET assigned_at = NOW() - INTERVAL '6 minutes' WHERE id = $1",
      [first.task.id]
    );

    const recoveryQueue = await admin("GET", "/admin/delivery-tasks/recovery");
    assert.equal(recoveryQueue.status, 200);
    assert.equal(recoveryQueue.body.meta.timeoutMinutes, 5);
    assert.equal(recoveryQueue.body.data.length, 1);
    assert.equal(recoveryQueue.body.data[0].id, first.task.id);
    assert.equal((await rider("GET", "/admin/delivery-tasks/recovery")).status, 403);
    const dashboard = await admin("GET", "/admin/dashboard");
    assert.equal(dashboard.status, 200);
    assert.ok(dashboard.body.data.staleAssignments >= 1);
    assert.equal(dashboard.body.data.assignmentRecoveryWindowMinutes, 5);

    const recovered = await admin("POST", `/admin/delivery-tasks/${first.task.id}/recover-assignment`, {
      reason: "Rider did not accept within the dispatch window",
    });
    assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
    assert.equal(recovered.body.data.status, "unassigned");
    assert.equal(recovered.body.data.riderId, null);
    assert.equal((await admin("GET", "/admin/delivery-tasks/recovery")).body.data.length, 0);

    const history = await database.client.query(
      "SELECT action, previous_rider_id, actor_id, reason FROM delivery_assignment_history WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1",
      [first.task.id]
    );
    assert.equal(history.rows[0].action, "recovered");
    assert.equal(history.rows[0].previous_rider_id, ids.rider);
    assert.equal(history.rows[0].reason, "Rider did not accept within the dispatch window");
    const audit = await database.client.query(
      "SELECT action FROM audit_logs WHERE entity_type = 'delivery_task' AND entity_id = $1 AND action = 'delivery.assignment_recovered'",
      [first.task.id]
    );
    assert.equal(audit.rowCount, 1);

    assert.equal((await admin("POST", `/admin/delivery-tasks/${second.task.id}/assign`, { riderId: ids.rider })).status, 200);
    assert.equal((await rider("POST", `/delivery/tasks/${second.task.id}/accept`, {})).status, 200);
    const atCapacityAfterAccept = await admin("POST", `/admin/delivery-tasks/${first.task.id}/assign`, { riderId: ids.rider });
    assert.equal(atCapacityAfterAccept.status, 409);
    assert.equal(atCapacityAfterAccept.body.error.code, "RIDER_CAPACITY_REACHED");
    const acceptedRecovery = await admin("POST", `/admin/delivery-tasks/${second.task.id}/recover-assignment`, {
      reason: "Try to recover an accepted task",
    });
    assert.equal(acceptedRecovery.status, 409);
  });
});
