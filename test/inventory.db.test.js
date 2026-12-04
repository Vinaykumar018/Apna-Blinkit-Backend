// Stock balances and movements against a real database.
// Runs only with RUN_DB_TESTS=1 (npm run test:db); everything is rolled back.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

const assert = require("node:assert/strict");
const { startRolledBackDatabase, startApi, randomPhone } = require("../test-support/db");
const { signAccessToken } = require("../src/utils/jwt");
const { withTransaction } = require("../src/config/db");
const { recordMovement } = require("../src/modules/inventory/inventory.service");
const app = require("../src/app");

let database;
let server;
const tokens = {};
const ids = {};
const suffix = Date.now().toString(36);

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
      [userId, `stock-${key}-${suffix}`, app]
    );
    tokens[key] = signAccessToken({ userId, sessionId, role });
    return userId;
  };
  await signedIn("admin", "super_admin", "admin");
  const guptaUser = await signedIn("gupta", "vendor", "vendor");

  const areaId = await one(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', TRUE) RETURNING id`,
    [`Stock Town ${suffix}`, `stock-town-${suffix}`]
  );
  const gupta = await one(
    `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
     VALUES ($1, $2, 'Owner', '+919000000002', 'active') RETURNING id`,
    [guptaUser, `Gupta ${suffix}`]
  );
  const store = (type, vendorId, name) =>
    one(
      `INSERT INTO stores (source_type, vendor_id, service_area_id, name, address_line, status, is_accepting_orders)
       VALUES ($1, $2, $3, $4, 'Main road', 'active', TRUE) RETURNING id`,
      [type, vendorId, areaId, name]
    );
  ids.hub = await store("hub", null, `Hub ${suffix}`);
  ids.guptaStore = await store("partner_store", gupta, `Gupta Kirana ${suffix}`);

  const categoryId = await one(
    `INSERT INTO categories (name, slug) VALUES ($1, $2) RETURNING id`,
    [`Stock Staples ${suffix}`, `stock-staples-${suffix}`]
  );
  const productId = await one(
    `INSERT INTO products (category_id, name, slug, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
    [categoryId, `Stock Atta ${suffix}`, `stock-atta-${suffix}`]
  );
  ids.variant = await one(
    `INSERT INTO product_variants (product_id, name, sku, base_unit, unit_quantity)
     VALUES ($1, '5 kg', $2, 'kg', 5) RETURNING id`,
    [productId, `SATTA-${suffix}`.toUpperCase()]
  );
  const listing = (storeId, mode) =>
    one(
      `INSERT INTO store_listings (store_id, variant_id, price_paise, stock_mode) VALUES ($1, $2, 25000, $3) RETURNING id`,
      [storeId, ids.variant, mode]
    );
  ids.hubListing = await listing(ids.hub, "tracked");
  ids.guptaListing = await listing(ids.guptaStore, "untracked");

  server = await startApi(app);
});

after(async () => {
  if (server) await server.close();
  if (database) await database.rollback();
});

const as = (who) => (method, path, body) => server.api(method, path, body, tokens[who]);
const admin = as("admin");
const gupta = as("gupta");
const move = (who, listingId, body) => who("POST", `/admin/listings/${listingId}/stock-movements`, body);

/** Run SQL that is expected to fail without aborting the surrounding test transaction. */
async function failingSql(sql, params) {
  await database.client.query("SAVEPOINT expect_failure");
  try {
    await database.client.query(sql, params);
    return null;
  } catch (error) {
    return error;
  } finally {
    await database.client.query("ROLLBACK TO SAVEPOINT expect_failure");
  }
}

test("stock balances and movements", async (t) => {
  await t.test("a counted listing with no stock cannot be bought", async () => {
    const listing = await admin("GET", `/admin/listings/${ids.hubListing}`);
    assert.equal(listing.body.data.onHand, 0);
    assert.equal(listing.body.data.availableQuantity, 0);
    assert.equal(listing.body.data.isSellable, false);

    const untracked = await admin("GET", `/admin/listings/${ids.guptaListing}`);
    assert.equal(untracked.body.data.onHand, null, "stock is not counted for this listing");
    assert.equal(untracked.body.data.isSellable, true);
  });

  await t.test("opening balance once, then receipts and losses with reasons", async () => {
    const opening = await move(admin, ids.hubListing, { type: "opening_balance", quantity: 20, reason: "First count" });
    assert.equal(opening.status, 201, JSON.stringify(opening.body));
    assert.equal(opening.body.data.movement.onHandAfter, 20);
    assert.equal(opening.body.data.movement.actorName, "Test admin");
    assert.equal(opening.body.data.listing.availableQuantity, 20);
    assert.equal(opening.body.data.listing.isSellable, true);

    const again = await move(admin, ids.hubListing, { type: "opening_balance", quantity: 5, reason: "Again" });
    assert.equal(again.status, 409);

    const receipt = await move(admin, ids.hubListing, {
      type: "purchase_receipt", quantity: 10, reason: "Supplier delivery", reference: "Bill 42",
    });
    assert.equal(receipt.body.data.movement.onHandAfter, 30);
    assert.equal(receipt.body.data.movement.referenceText, "Bill 42");

    const damage = await move(admin, ids.hubListing, { type: "damage", quantity: 3, reason: "Torn bags" });
    assert.equal(damage.body.data.movement.onHandChange, -3);
    assert.equal(damage.body.data.movement.onHandAfter, 27);

    const fix = await move(admin, ids.hubListing, { type: "manual_adjustment", quantity: -2, reason: "Entered twice" });
    assert.equal(fix.body.data.movement.onHandAfter, 25);
  });

  await t.test("bad entries are refused and change nothing", async () => {
    const tooMany = await move(admin, ids.hubListing, { type: "damage", quantity: 26, reason: "Flood" });
    assert.equal(tooMany.status, 409);
    assert.equal(tooMany.body.error.code, "INSUFFICIENT_STOCK");

    assert.equal((await move(admin, ids.hubListing, { type: "damage", quantity: 1 })).status, 400, "reason required");
    assert.equal((await move(admin, ids.hubListing, { type: "manual_adjustment", quantity: 0, reason: "Nothing" })).status, 400);
    assert.equal((await move(admin, ids.hubListing, { type: "damage", quantity: -1, reason: "Minus" })).status, 400);
    assert.equal(
      (await move(admin, ids.hubListing, { type: "sale_deduction", quantity: 1, reason: "Sold" })).status,
      400,
      "sales are recorded by orders"
    );

    const untracked = await move(admin, ids.guptaListing, { type: "purchase_receipt", quantity: 5, reason: "Delivery" });
    assert.equal(untracked.status, 409);
    assert.equal(untracked.body.error.code, "NOT_READY");

    const listing = await admin("GET", `/admin/listings/${ids.hubListing}`);
    assert.equal(listing.body.data.onHand, 25);
  });

  await t.test("a physical count sets the total and records the difference", async () => {
    const count = await move(admin, ids.hubListing, { type: "stock_count", quantity: 24, reason: "Weekly count" });
    assert.equal(count.status, 201);
    assert.equal(count.body.data.movement.onHandChange, -1);

    const same = await move(admin, ids.hubListing, { type: "stock_count", quantity: 24, reason: "Recount" });
    assert.equal(same.status, 201, "a count may confirm the balance");
    assert.equal(same.body.data.movement.onHandChange, 0);
  });

  await t.test("stock held for orders cannot be removed", async () => {
    await withTransaction((db) =>
      recordMovement(db, {
        storeId: ids.hub, variantId: ids.variant, type: "reservation", reservedChange: 5, referenceType: "test",
      })
    );
    const listing = await admin("GET", `/admin/listings/${ids.hubListing}`);
    assert.equal(listing.body.data.reserved, 5);
    assert.equal(listing.body.data.availableQuantity, 19);

    assert.equal((await move(admin, ids.hubListing, { type: "damage", quantity: 20, reason: "Rats" })).status, 409);
    const low = await move(admin, ids.hubListing, { type: "stock_count", quantity: 4, reason: "Count" });
    assert.equal(low.status, 409);
    assert.equal(low.body.error.code, "INSUFFICIENT_STOCK");

    const allHeld = await move(admin, ids.hubListing, { type: "stock_count", quantity: 5, reason: "Count" });
    assert.equal(allHeld.status, 201);
    assert.equal(allHeld.body.data.listing.availableQuantity, 0);
    assert.equal(allHeld.body.data.listing.isSellable, false, "everything left is held for orders");
    await move(admin, ids.hubListing, { type: "purchase_receipt", quantity: 15, reason: "Delivery" });
  });

  await t.test("the database itself refuses negative stock and edited history", async () => {
    const negative = await failingSql(
      "UPDATE inventory_balances SET on_hand = 1 WHERE store_id = $1 AND variant_id = $2",
      [ids.hub, ids.variant]
    );
    assert.match(negative.message, /inventory_balances_reserved_within_on_hand/);

    const edit = await failingSql("UPDATE stock_movements SET on_hand_change = 100 WHERE store_id = $1", [ids.hub]);
    assert.match(edit.message, /cannot be changed or deleted/);
    const remove = await failingSql("DELETE FROM stock_movements WHERE store_id = $1", [ids.hub]);
    assert.match(remove.message, /cannot be changed or deleted/);
  });

  await t.test("low-stock warning only when a level is set", async () => {
    const before = await admin("GET", `/admin/listings?lowStock=true&storeId=${ids.hub}`);
    assert.equal(before.body.meta.total, 0, "no level set, no warning");

    const set = await admin("PATCH", `/admin/listings/${ids.hubListing}`, { lowStockThreshold: 15 });
    assert.equal(set.body.data.isLowStock, true, "15 free of 20, 5 held");
    const low = await admin("GET", `/admin/listings?lowStock=true&storeId=${ids.hub}`);
    assert.deepEqual(low.body.data.map((l) => l.id), [ids.hubListing]);

    const inStock = await admin("GET", `/admin/listings?inStock=true&storeId=${ids.hub}`);
    assert.equal(inStock.body.meta.total, 1);
    const outOfStock = await admin("GET", `/admin/listings?inStock=false&storeId=${ids.hub}`);
    assert.equal(outOfStock.body.meta.total, 0);

    const tracked = await admin("GET", `/admin/listings?stockMode=untracked&storeId=${ids.guptaStore}`);
    assert.deepEqual(tracked.body.data.map((l) => l.id), [ids.guptaListing]);
  });

  await t.test("history is newest first, filterable and in the audit log", async () => {
    const history = await admin("GET", `/admin/listings/${ids.hubListing}/stock-movements?pageSize=50`);
    assert.equal(history.status, 200);
    const types = history.body.data.map((m) => m.type);
    assert.equal(types[0], "purchase_receipt");
    assert.equal(types.at(-1), "opening_balance");
    assert.ok(types.includes("reservation"));

    const damage = await admin("GET", `/admin/listings/${ids.hubListing}/stock-movements?type=damage`);
    assert.deepEqual(damage.body.data.map((m) => m.reason), ["Torn bags"]);

    const all = await admin("GET", `/admin/stock-movements?storeId=${ids.hub}&pageSize=1`);
    assert.equal(all.body.meta.total, history.body.meta.total);
    const bill = await admin("GET", `/admin/stock-movements?search=${encodeURIComponent("Bill 42")}`);
    assert.deepEqual(bill.body.data.map((m) => m.type), ["purchase_receipt"]);

    const log = await admin("GET", `/admin/audit-logs?entityType=stock_movement&entityId=${damage.body.data[0].id}`);
    assert.equal(log.body.data[0].action, "stock.damage");
  });

  await t.test("a vendor counts stock only for their own counted listings", async () => {
    await admin("PATCH", `/admin/listings/${ids.guptaListing}`, { stockMode: "tracked" });
    const own = await gupta("POST", `/vendor/listings/${ids.guptaListing}/stock-movements`, {
      type: "opening_balance", quantity: 8, reason: "Shelf count",
    });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    assert.equal(own.body.data.listing.availableQuantity, 8);

    const hub = await gupta("POST", `/vendor/listings/${ids.hubListing}/stock-movements`, {
      type: "damage", quantity: 1, reason: "Not mine",
    });
    assert.equal(hub.status, 404);
    assert.equal((await gupta("GET", `/vendor/listings/${ids.hubListing}/stock-movements`)).status, 404);

    const mine = await gupta("GET", `/vendor/listings/${ids.guptaListing}/stock-movements`);
    assert.equal(mine.body.meta.total, 1);
    assert.equal((await gupta("GET", "/admin/stock-movements")).status, 403);
  });
});
