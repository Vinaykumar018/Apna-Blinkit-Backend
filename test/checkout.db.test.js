// Cart, checkout quote, order placement with stock holds, and cancellation,
// against a real database. Runs only with RUN_DB_TESTS=1; everything is rolled back.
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
const { expireUnacceptedOrders } = require("../src/modules/order/order.service");

let database;
let server;
const tokens = {};
const ids = {};
const suffix = Date.now().toString(36);
const savedOrders = { ...env.orders };

before(async () => {
  database = await startRolledBackDatabase();
  const { client } = database;
  const one = async (sql, params) => (await client.query(sql, params)).rows[0].id;

  const signedIn = async (key, role, app = role) => {
    const userId = await one(
      `INSERT INTO users (name, phone, password_hash, role, is_active)
       VALUES ($1, $2, 'not-a-real-hash', $3, TRUE) RETURNING id`,
      [`Test ${key}`, randomPhone(), role]
    );
    const sessionId = await one(
      `INSERT INTO auth_sessions (user_id, refresh_token_hash, app, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 day') RETURNING id`,
      [userId, `checkout-${key}-${suffix}`, app]
    );
    tokens[key] = signAccessToken({ userId, sessionId, role });
    return userId;
  };
  await signedIn("admin", "super_admin", "admin");
  ids.asha = await signedIn("asha", "customer");
  ids.bina = await signedIn("bina", "customer");
  const vendorUser = await signedIn("vendor", "vendor");
  const otherVendorUser = await signedIn("other-vendor", "vendor");
  ids.rider = await signedIn("rider", "delivery_partner", "rider");

  const areaId = await one(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', TRUE) RETURNING id`,
    [`Checkout Town ${suffix}`, `checkout-town-${suffix}`]
  );
  await client.query(
    `INSERT INTO delivery_partners (user_id, service_area_id, vehicle_type, status, is_online)
     VALUES ($1, $2, 'bicycle', 'active', TRUE)`,
    [ids.rider, areaId]
  );
  const zone = (name) =>
    one(
      `INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, is_active)
       VALUES ($1, $2, 'town', 'on_demand', TRUE) RETURNING id`,
      [areaId, name]
    );
  ids.ward1 = await zone("Ward 1");
  ids.ward2 = await zone("Ward 2");

  const vendorId = await one(
    `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
     VALUES ($1, $2, 'Owner', '+919000000003', 'active') RETURNING id`,
    [vendorUser, `Checkout Vendor ${suffix}`]
  );
  await one(
    `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
     VALUES ($1, $2, 'Other Owner', '+919000000004', 'active') RETURNING id`,
    [otherVendorUser, `Other Vendor ${suffix}`]
  );
  const store = async (name, { accepting = true, zones = [ids.ward1] } = {}) => {
    const id = await one(
      `INSERT INTO stores (source_type, vendor_id, service_area_id, name, address_line, status, is_accepting_orders)
       VALUES ('partner_store', $1, $2, $3, 'Main road', 'active', $4) RETURNING id`,
      [vendorId, areaId, name, accepting]
    );
    for (const z of zones) await client.query("INSERT INTO store_service_zones (store_id, zone_id) VALUES ($1, $2)", [id, z]);
    // Open all day, every day, so the tests do not depend on the clock.
    // 24:00 is the end of the day; 23:59 would leave the shop closed in the last minute.
    for (let day = 0; day < 7; day++) {
      await client.query(
        "INSERT INTO store_hours (store_id, day_of_week, opens_at, closes_at) VALUES ($1, $2, '00:00', '24:00')",
        [id, day]
      );
    }
    return id;
  };
  ids.gupta = await store(`Gupta Kirana ${suffix}`, { zones: [ids.ward1, ids.ward2] });
  ids.ramesh = await store(`Ramesh Sabzi ${suffix}`);
  ids.closed = await store(`Closed Shop ${suffix}`, { accepting: false });

  const categoryId = await one(`INSERT INTO categories (name, slug) VALUES ($1, $2) RETURNING id`, [
    `Checkout Staples ${suffix}`,
    `checkout-staples-${suffix}`,
  ]);
  const variant = async (name, active = true) => {
    const productId = await one(
      `INSERT INTO products (category_id, name, slug, is_active) VALUES ($1, $2, $3, $4) RETURNING id`,
      [categoryId, `${name} ${suffix}`, `${name.toLowerCase()}-${suffix}`, active]
    );
    return one(
      `INSERT INTO product_variants (product_id, name, sku, base_unit, unit_quantity)
       VALUES ($1, '1 kg', $2, 'kg', 1) RETURNING id`,
      [productId, `${name}-${suffix}`.toUpperCase()]
    );
  };
  const milk = await variant("Milk");
  const atta = await variant("Atta");
  const hidden = await variant("Hidden", false);
  const listing = (storeId, variantId, price, mode = "untracked") =>
    one(
      `INSERT INTO store_listings (store_id, variant_id, price_paise, stock_mode) VALUES ($1, $2, $3, $4) RETURNING id`,
      [storeId, variantId, price, mode]
    );
  ids.milk = await listing(ids.gupta, milk, 3000);
  ids.atta = await listing(ids.ramesh, atta, 25000, "tracked");
  ids.hidden = await listing(ids.gupta, hidden, 1000);
  ids.closedMilk = await listing(ids.closed, milk, 2900);

  const address = (userId, zoneId) =>
    one(
      `INSERT INTO customer_addresses (user_id, recipient_name, phone, address_line, zone_id, is_default)
       VALUES ($1, 'Asha', '+919000000009', 'House 4, Ward road', $2, FALSE) RETURNING id`,
      [userId, zoneId]
    );
  ids.ashaHome = await address(ids.asha, ids.ward1);
  ids.ashaWard2 = await address(ids.asha, ids.ward2);
  ids.binaHome = await address(ids.bina, ids.ward1);

  server = await startApi(app);

  // Three packs of atta at Ramesh's shop.
  const stock = await server.api(
    "POST",
    `/admin/listings/${ids.atta}/stock-movements`,
    { type: "opening_balance", quantity: 3, reason: "First count" },
    tokens.admin
  );
  assert.equal(stock.status, 201, JSON.stringify(stock.body));
});

after(async () => {
  Object.assign(env.orders, savedOrders);
  if (server) await server.close();
  if (database) await database.rollback();
});

const as = (who) => (method, path, body) => server.api(method, path, body, tokens[who]);
const admin = as("admin");
const asha = as("asha");
const bina = as("bina");
const vendor = as("vendor");
const otherVendor = as("other-vendor");
const rider = as("rider");
const setItem = (who, listingId, quantity) => who("PUT", `/customer/cart/items/${listingId}`, { quantity });
const listing = async (id) => (await admin("GET", `/admin/listings/${id}`)).body.data;

test("cart, checkout and orders", async (t) => {
  let placed;
  let partialTask;

  await t.test("the cart holds items from several shops, grouped by shop", async () => {
    assert.equal((await setItem(asha, ids.milk, 2)).status, 200);
    const cart = await setItem(asha, ids.atta, 2);
    assert.equal(cart.status, 200, JSON.stringify(cart.body));
    const { stores, itemsTotalPaise, itemCount } = cart.body.data;
    assert.deepEqual(stores.map((s) => s.storeId).sort(), [ids.gupta, ids.ramesh].sort());
    assert.equal(itemCount, 4);
    assert.equal(itemsTotalPaise, 2 * 3000 + 2 * 25000);
    assert.equal(stores.find((s) => s.storeId === ids.ramesh).subtotalPaise, 50000);
  });

  await t.test("the cart refuses what cannot be bought", async () => {
    const hidden = await setItem(asha, ids.hidden, 1);
    assert.equal(hidden.status, 409);
    assert.equal(hidden.body.error.code, "NOT_AVAILABLE");

    const tooMany = await setItem(asha, ids.atta, 4);
    assert.equal(tooMany.status, 409);
    assert.equal(tooMany.body.error.code, "INSUFFICIENT_STOCK");

    assert.equal((await setItem(asha, ids.milk, 51)).status, 400, "technical limit per line");

    env.orders.maxShopsPerCheckout = 2;
    const third = await setItem(asha, ids.closedMilk, 1);
    assert.equal(third.status, 409);
    assert.equal(third.body.error.code, "TOO_MANY_SHOPS");
    env.orders.maxShopsPerCheckout = savedOrders.maxShopsPerCheckout;

    const cart = (await asha("GET", "/customer/cart")).body.data;
    assert.equal(cart.itemCount, 4, "nothing changed");
  });

  await t.test("the quote names what blocks the order, including undecided business values", async () => {
    Object.assign(env.orders, { deliveryFeePaise: null, paymentMethods: [] });
    const off = await asha("POST", "/customer/checkout/quote", { addressId: ids.ashaHome });
    assert.equal(off.status, 200);
    assert.equal(off.body.data.canPlace, false);
    assert.deepEqual(off.body.data.blockers.map((b) => b.code).sort(), ["DELIVERY_FEE_NOT_SET", "PAYMENT_NOT_SET"]);
    assert.equal(off.body.data.totalPaise, null);

    Object.assign(env.orders, { deliveryFeePaise: 1500, paymentMethods: ["cod"] });
    const on = await asha("POST", "/customer/checkout/quote", { addressId: ids.ashaHome });
    assert.equal(on.body.data.canPlace, true, JSON.stringify(on.body.data.blockers));
    assert.equal(on.body.data.totalPaise, 56000 + 1500, "one delivery fee for the whole checkout");

    const ward2 = await asha("POST", "/customer/checkout/quote", { addressId: ids.ashaWard2 });
    assert.equal(ward2.body.data.canPlace, false);
    const ramesh = ward2.body.data.stores.find((s) => s.storeId === ids.ramesh);
    assert.equal(ramesh.problems[0].code, "not_delivering_here");

    env.orders.minOrderPaise = 100000;
    const below = await asha("POST", "/customer/checkout/quote", { addressId: ids.ashaHome });
    assert.ok(below.body.data.blockers.some((b) => b.code === "BELOW_MINIMUM"));
    env.orders.minOrderPaise = null;

    assert.equal((await asha("POST", "/customer/checkout/quote", { addressId: ids.binaHome })).status, 404);
  });

  await t.test("placing checks the total and payment, then makes one order per shop and holds stock", async () => {
    const order = { addressId: ids.ashaHome, paymentMethod: "cod", expectedTotalPaise: 57500, idempotencyKey: `asha-${suffix}-1` };

    const stale = await asha("POST", "/customer/checkout", { ...order, expectedTotalPaise: 50000 });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, "PRICE_CHANGED");

    const online = await asha("POST", "/customer/checkout", { ...order, paymentMethod: "online" });
    assert.equal(online.status, 400, "online payment is not switched on");

    const res = await asha("POST", "/customer/checkout", order);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    placed = res.body.data;
    assert.match(placed.checkoutNumber, /^CK-/);
    assert.equal(placed.totalPaise, 57500);
    assert.equal(placed.deliveryFeePaise, 1500);
    assert.equal(placed.paymentStatus, "pending");
    assert.equal(placed.addressLine, "House 4, Ward road");
    assert.equal(placed.orders.length, 2);
    const rameshOrder = placed.orders.find((o) => o.storeId === ids.ramesh);
    assert.equal(rameshOrder.status, "pending_confirmation");
    assert.equal(rameshOrder.items[0].quantity, 2);
    assert.equal(rameshOrder.items[0].stockHeld, true);

    const atta = await listing(ids.atta);
    assert.equal(atta.reserved, 2);
    assert.equal(atta.availableQuantity, 1);

    const cart = (await asha("GET", "/customer/cart")).body.data;
    assert.equal(cart.itemCount, 0, "the cart is emptied");

    const again = await asha("POST", "/customer/checkout", order);
    assert.equal(again.status, 200, "a repeated tap returns the same order");
    assert.equal(again.body.data.id, placed.id);
    assert.equal((await listing(ids.atta)).reserved, 2, "no second hold");
  });

  await t.test("two customers cannot both get the last pack", async () => {
    assert.equal((await setItem(asha, ids.atta, 1)).status, 200);
    assert.equal((await setItem(bina, ids.atta, 1)).status, 200, "one pack is still free");

    const first = await asha("POST", "/customer/checkout", {
      addressId: ids.ashaHome, paymentMethod: "cod", expectedTotalPaise: 26500, idempotencyKey: `asha-${suffix}-2`,
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await bina("POST", "/customer/checkout", {
      addressId: ids.binaHome, paymentMethod: "cod", expectedTotalPaise: 26500, idempotencyKey: `bina-${suffix}-1`,
    });
    assert.equal(second.status, 409);

    const atta = await listing(ids.atta);
    assert.equal(atta.reserved, 3);
    assert.equal(atta.onHand, 3);
    assert.equal(atta.isSellable, false, "nothing left to sell");
    const binaOrders = await bina("GET", "/customer/orders");
    assert.equal(binaOrders.body.meta.total, 0);
  });

  await t.test("customers see only their own orders; admins see and search all", async () => {
    const mine = await asha("GET", "/customer/orders");
    assert.equal(mine.body.meta.total, 2);
    // Both checkouts share one test transaction, so their created_at is equal; order is not checked here.
    assert.ok(mine.body.data.some((c) => c.id === placed.id));
    assert.equal(mine.body.data.find((c) => c.id === placed.id).orders.length, 2);
    assert.equal((await bina("GET", `/customer/orders/${placed.id}`)).status, 404);
    assert.equal((await asha("GET", `/customer/orders/${placed.id}`)).body.data.orders.length, 2);

    const rameshOrder = placed.orders.find((o) => o.storeId === ids.ramesh);
    const byStore = await admin("GET", `/admin/orders?storeId=${ids.ramesh}`);
    assert.equal(byStore.body.meta.total, 2);
    const byNumber = await admin("GET", `/admin/orders?search=${rameshOrder.orderNumber}`);
    assert.deepEqual(byNumber.body.data.map((o) => o.id), [rameshOrder.id]);

    const detail = await admin("GET", `/admin/orders/${rameshOrder.id}`);
    assert.equal(detail.body.data.customerName, "Test asha");
    assert.equal(detail.body.data.checkout.totalPaise, 57500);
    assert.equal(detail.body.data.otherOrders.length, 1, "the Gupta order in the same checkout");
    assert.equal(detail.body.data.history[0].toStatus, "pending_confirmation");
  });

  await t.test("order lines keep the price paid when the shop changes it later", async () => {
    await admin("PATCH", `/admin/listings/${ids.milk}`, { pricePaise: 3500 });
    const guptaOrder = placed.orders.find((o) => o.storeId === ids.gupta);
    const detail = await admin("GET", `/admin/orders/${guptaOrder.id}`);
    assert.equal(detail.body.data.items[0].unitPricePaise, 3000);
  });

  await t.test("vendors see only their stores and process or reject each store order", async () => {
    const guptaOrder = placed.orders.find((o) => o.storeId === ids.gupta);
    const rameshOrder = placed.orders.find((o) => o.storeId === ids.ramesh);

    const mine = await vendor("GET", "/vendor/orders");
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.meta.total, 3);
    assert.ok(mine.body.data.every((order) => [ids.gupta, ids.ramesh].includes(order.storeId)));
    assert.equal((await otherVendor("GET", `/vendor/orders/${guptaOrder.id}`)).status, 404);

    const detail = await vendor("GET", `/vendor/orders/${guptaOrder.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.items[0].unitPricePaise, 3000);
    assert.equal(detail.body.data.checkout.recipientName, "Asha");

    assert.equal((await vendor("POST", `/vendor/orders/${guptaOrder.id}/accept`, {})).status, 200);
    assert.equal((await vendor("POST", `/vendor/orders/${guptaOrder.id}/accept`, {})).status, 409);
    assert.equal((await vendor("POST", `/vendor/orders/${guptaOrder.id}/prepare`, {})).status, 200);
    const item = detail.body.data.items[0];
    assert.equal((await vendor("POST", `/vendor/orders/${guptaOrder.id}/ready`, {})).body.error.code, "NOT_READY");
    const packingPath = `/vendor/orders/${guptaOrder.id}/items/${item.id}/packing`;
    const counts = { pickedQuantity: item.quantity, packedQuantity: item.quantity };
    assert.equal((await otherVendor("PUT", packingPath, counts)).status, 404);
    assert.equal((await vendor("PUT", packingPath, { pickedQuantity: 0, packedQuantity: 1 })).status, 400);
    assert.equal((await vendor("PUT", packingPath, { ...counts, pickedQuantity: item.quantity + 1 })).status, 400);
    assert.equal((await vendor("PUT", packingPath, { ...counts, packedQuantity: item.quantity - 1 })).status, 200);
    assert.equal((await vendor("POST", `/vendor/orders/${guptaOrder.id}/ready`, {})).body.error.code, "NOT_READY");
    assert.equal((await vendor("PUT", packingPath, counts)).status, 200);
    assert.equal((await vendor("PUT", packingPath, counts)).status, 200, "retries return the same saved counts");
    assert.equal((await vendor("POST", `/vendor/orders/${guptaOrder.id}/ready`, {})).status, 200);
    assert.equal((await vendor("PUT", packingPath, { ...counts, packedQuantity: 0 })).status, 409);

    const ready = await vendor("GET", `/vendor/orders/${guptaOrder.id}`);
    assert.equal(ready.body.data.status, "ready_for_pickup");
    assert.equal(ready.body.data.items[0].packedQuantity, item.quantity);
    assert.deepEqual(
      ready.body.data.history.map((entry) => entry.toStatus),
      ["pending_confirmation", "confirmed", "preparing", "ready_for_pickup"]
    );

    assert.equal((await vendor("POST", `/vendor/orders/${rameshOrder.id}/reject`, {})).status, 400);
    const rejected = await vendor(
      "POST",
      `/vendor/orders/${rameshOrder.id}/reject`,
      { reason: "Item damaged before packing" }
    );
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal(rejected.body.data.status, "cancelled");
    assert.equal((await listing(ids.atta)).reserved, 1, "only the other checkout remains held");
    assert.equal((await vendor("POST", `/vendor/orders/${rameshOrder.id}/reject`, { reason: "Again" })).status, 409);
  });

  await t.test("a rejected shop releases its pickup stop and recalculates the remaining COD amount", async () => {
    const tasks = await admin("GET", `/admin/delivery-tasks?search=${placed.checkoutNumber}`);
    assert.equal(tasks.status, 200);
    const task = tasks.body.data.find((row) => row.checkoutId === placed.id);
    assert.ok(task);
    assert.equal(task.canDispatch, true);
    assert.equal(task.stops.find((stop) => stop.storeId === ids.ramesh).status, "cancelled");
    assert.equal(task.currentItemsTotalPaise, 6000);
    assert.equal(task.currentDeliveryFeePaise, 1500);
    assert.equal(task.currentTotalPaise, 7500);

    const checkout = await asha("GET", `/customer/orders/${placed.id}`);
    assert.equal(checkout.body.data.totalPaise, 57500);
    assert.equal(checkout.body.data.currentTotalPaise, 7500);
    assert.equal((await asha("GET", "/customer/orders")).body.data.find((row) => row.id === placed.id).currentTotalPaise, 7500);
    const assignment = await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.rider });
    assert.equal(assignment.status, 200, JSON.stringify(assignment.body));
    assert.equal(assignment.body.data.currentTotalPaise, 7500);
    partialTask = assignment.body.data;
  });

  await t.test("admin can still cancel a ready shop order without cancelling the other checkout order", async () => {
    const guptaOrder = placed.orders.find((o) => o.storeId === ids.gupta);
    const rameshOrder = placed.orders.find((o) => o.storeId === ids.ramesh);
    assert.equal((await admin("POST", `/admin/orders/${guptaOrder.id}/cancel`, {})).status, 400, "reason required");
    assert.equal((await rider("POST", `/delivery/tasks/${partialTask.id}/accept`, {})).status, 200);
    const report = await rider("POST", `/delivery/tasks/${partialTask.id}/exceptions`, {
      clientReportId: randomUUID(), reason: "store_handover_delay",
    });
    assert.equal(report.status, 201);

    const cancel = await admin(
      "POST",
      `/admin/orders/${guptaOrder.id}/cancel`,
      { reason: "Customer called to cancel" }
    );
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    assert.equal(cancel.body.data.status, "cancelled");
    assert.equal((await listing(ids.atta)).reserved, 1, "unrelated held stock stays reserved");
    const checkout = (await asha("GET", `/customer/orders/${placed.id}`)).body.data;
    assert.equal(checkout.currentTotalPaise, 0);
    assert.equal(checkout.currentDeliveryFeePaise, 0);
    assert.equal(checkout.delivery.status, "cancelled");
    assert.equal(checkout.delivery.otp, null);
    const queue = await admin("GET", `/admin/delivery-tasks/exceptions?taskId=${partialTask.id}&status=resolved`);
    assert.equal(queue.body.data[0].resolution, "task_cancelled");

    assert.equal((await admin("POST", `/admin/orders/${guptaOrder.id}/cancel`, { reason: "Again" })).status, 409);
    assert.equal((await admin("GET", `/admin/orders/${rameshOrder.id}`)).body.data.status, "cancelled");

    const history = (await admin("GET", `/admin/orders/${guptaOrder.id}`)).body.data.history;
    assert.equal(history.at(-1).toStatus, "cancelled");
    assert.equal(history.at(-1).reason, "Customer called to cancel");

    const moves = await admin("GET", `/admin/listings/${ids.atta}/stock-movements?type=reservation_release`);
    assert.equal(moves.body.data[0].reservedChange, -2);
  });

  await t.test("the original cancellation flow stays independently auditable", async () => {
    const rameshOrder = placed.orders.find((o) => o.storeId === ids.ramesh);
    const history = (await admin("GET", `/admin/orders/${rameshOrder.id}`)).body.data.history;
    assert.equal(history.at(-1).toStatus, "cancelled");
    assert.equal(history.at(-1).reason, "Item damaged before packing");
  });

  async function prepareMultiShopCheckout(idempotencyKey) {
    assert.equal((await setItem(asha, ids.atta, 1)).status, 200);
    assert.equal((await setItem(asha, ids.milk, 1)).status, 200);
    const quote = await asha("POST", "/customer/checkout/quote", { addressId: ids.ashaHome });
    const placedAgain = await asha("POST", "/customer/checkout", {
      addressId: ids.ashaHome,
      paymentMethod: "cod",
      expectedTotalPaise: quote.body.data.totalPaise,
      idempotencyKey,
    });
    assert.equal(placedAgain.status, 201, JSON.stringify(placedAgain.body));
    const checkout = placedAgain.body.data;
    for (const order of checkout.orders) {
      for (const action of ["accept", "prepare"]) {
        assert.equal((await vendor("POST", `/vendor/orders/${order.id}/${action}`, {})).status, 200);
      }
      for (const item of order.items) {
        const response = await vendor("PUT", `/vendor/orders/${order.id}/items/${item.id}/packing`, {
          pickedQuantity: item.quantity, packedQuantity: item.quantity,
        });
        assert.equal(response.status, 200, JSON.stringify(response.body));
      }
      assert.equal((await vendor("POST", `/vendor/orders/${order.id}/ready`, {})).status, 200);
    }

    const { body } = await admin("GET", `/admin/delivery-tasks?search=${checkout.checkoutNumber}`);
    const [task] = body.data;
    assert.equal((await admin("POST", `/admin/delivery-tasks/${task.id}/assign`, { riderId: ids.rider })).status, 200);
    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/accept`, {})).status, 200);
    return { checkout, task };
  }

  await t.test("cancelling the final uncollected shop lets the rider deliver the picked-up order", async () => {
    const { checkout, task } = await prepareMultiShopCheckout(`asha-${suffix}-partial-late`);
    const collected = task.stops.find((stop) => stop.storeId === ids.ramesh);
    const pending = task.stops.find((stop) => stop.storeId === ids.gupta);
    const collectedProof = (await vendor("GET", `/vendor/orders/${collected.orderId}/pickup-code`)).body.data;
    const pendingProof = (await vendor("GET", `/vendor/orders/${pending.orderId}/pickup-code`)).body.data;
    assert.equal(collectedProof.stopId, collected.id);
    assert.equal(pendingProof.stopId, pending.id);
    assert.equal((await otherVendor("GET", `/vendor/orders/${collected.orderId}/pickup-code`)).status, 404);
    const wrongCode = pendingProof.pickupCode !== collectedProof.pickupCode ? pendingProof.pickupCode
      : collectedProof.pickupCode === "000000" ? "000001" : "000000";
    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/stops/${collected.id}/pickup`, { pickupCode: wrongCode }))
      .body.error.code, "INVALID_PICKUP_CODE");
    const pickup = await rider("POST", `/delivery/tasks/${task.id}/stops/${collected.id}/pickup`, { pickupCode: collectedProof.pickupCode });
    assert.equal(pickup.body.data.status, "picking_up");
    assert.equal((await admin("POST", `/admin/orders/${collected.orderId}/cancel`, { reason: "Attempt after pickup" })).status, 409);
    assert.equal((await admin("POST", `/admin/orders/${pending.orderId}/cancel`, { reason: "Store unable to fulfil" })).status, 200);
    assert.equal((await vendor("GET", `/vendor/orders/${pending.orderId}/pickup-code`)).status, 409);

    const riderTasks = (await rider("GET", "/delivery/assigned")).body.data;
    const current = riderTasks.find((delivery) => delivery.id === task.id);
    assert.equal(current.status, "out_for_delivery");
    assert.equal(current.currentTotalPaise, 26500);
    assert.equal(current.stops.find((stop) => stop.id === pending.id).status, "cancelled");
    const delivered = await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    const finalCheckout = (await asha("GET", `/customer/orders/${checkout.id}`)).body.data;
    assert.equal(finalCheckout.orders.find((order) => order.id === pending.orderId).status, "cancelled");
    assert.equal(finalCheckout.orders.find((order) => order.id === collected.orderId).status, "delivered");
    assert.equal(finalCheckout.currentTotalPaise, 26500);
    assert.equal((await listing(ids.atta)).reserved, 1);
  });

  await t.test("a multi-shop checkout requires a verified handover from each shop", async () => {
    const { checkout, task } = await prepareMultiShopCheckout(`asha-${suffix}-both-pickups`);
    const [first, second] = task.stops;
    const firstProof = await vendor("GET", `/vendor/orders/${first.orderId}/pickup-code`);
    const firstPickup = await rider("POST", `/delivery/tasks/${task.id}/stops/${first.id}/pickup`, {
      pickupCode: firstProof.body.data.pickupCode,
    });
    assert.equal(firstPickup.status, 200);
    assert.equal(firstPickup.body.data.status, "picking_up");
    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp })).status, 409);

    const secondProof = await vendor("GET", `/vendor/orders/${second.orderId}/pickup-code`);
    const lastPickup = await rider("POST", `/delivery/tasks/${task.id}/stops/${second.id}/pickup`, {
      pickupCode: secondProof.body.data.pickupCode,
    });
    assert.equal(lastPickup.status, 200);
    assert.equal(lastPickup.body.data.status, "out_for_delivery");
    assert.ok(lastPickup.body.data.stops.every((stop) => stop.pickupVerifiedAt));
    assert.equal((await rider("POST", `/delivery/tasks/${task.id}/deliver`, { otp: checkout.delivery.otp })).status, 200);
  });

  await t.test("expired COD shop orders release holds without cancelling accepted shops", async () => {
    env.orders.acceptanceExpiryMinutes = 15;
    const restock = await admin("POST", `/admin/listings/${ids.atta}/stock-movements`, {
      type: "purchase_receipt", quantity: 1, reason: "Stock for expiry scenario",
    });
    assert.equal(restock.status, 201);
    assert.equal((await setItem(asha, ids.atta, 1)).status, 200);
    assert.equal((await setItem(asha, ids.milk, 1)).status, 200);
    const quote = (await asha("POST", "/customer/checkout/quote", { addressId: ids.ashaHome })).body.data;
    const response = await asha("POST", "/customer/checkout", {
      addressId: ids.ashaHome, paymentMethod: "cod", expectedTotalPaise: quote.totalPaise,
      idempotencyKey: `asha-${suffix}-expiry`,
    });
    assert.equal(response.status, 201);
    const checkout = response.body.data;
    const pending = checkout.orders.find((row) => row.storeId === ids.ramesh);
    const accepted = checkout.orders.find((row) => row.storeId === ids.gupta);
    assert.equal((await vendor("POST", `/vendor/orders/${accepted.id}/accept`, {})).status, 200);
    const before = (await asha("GET", `/customer/orders/${checkout.id}`)).body.data;
    assert.equal(before.orders.find((row) => row.id === pending.id).status, "pending_confirmation");
    await database.client.query("UPDATE orders SET created_at = NOW() - INTERVAL '16 minutes' WHERE checkout_id = $1", [checkout.id]);
    const lateAccept = await vendor("POST", `/vendor/orders/${pending.id}/accept`, {});
    assert.equal(lateAccept.body.error.code, "ORDER_EXPIRED");
    const heldBefore = (await listing(ids.atta)).reserved;
    await expireUnacceptedOrders();
    await expireUnacceptedOrders();
    const after = (await asha("GET", `/customer/orders/${checkout.id}`)).body.data;
    assert.equal(after.orders.find((row) => row.id === pending.id).status, "cancelled");
    assert.equal(after.orders.find((row) => row.id === accepted.id).status, "confirmed");
    assert.equal(after.currentTotalPaise, accepted.itemsTotalPaise + checkout.deliveryFeePaise);
    assert.equal((await listing(ids.atta)).reserved, heldBefore - 1);
    const history = (await admin("GET", `/admin/orders/${pending.id}`)).body.data.history;
    const cancellations = history.filter((entry) => entry.toStatus === "cancelled");
    assert.equal(cancellations.length, 1);
    assert.match(cancellations[0].reason, /15 minutes/);
  });
});
