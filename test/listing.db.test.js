// Store listings (price and availability per store) against a real database.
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
      [userId, `listing-${key}-${suffix}`, app]
    );
    tokens[key] = signAccessToken({ userId, sessionId, role });
    return userId;
  };
  await signedIn("admin", "super_admin", "admin");
  const guptaUser = await signedIn("gupta", "vendor", "vendor");
  const sharmaUser = await signedIn("sharma", "vendor", "vendor");

  const areaId = await one(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', TRUE) RETURNING id`,
    [`Listing Town ${suffix}`, `listing-town-${suffix}`]
  );
  const vendor = (userId, name) =>
    one(
      `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
       VALUES ($1, $2, 'Owner', '+919000000001', 'active') RETURNING id`,
      [userId, name]
    );
  const gupta = await vendor(guptaUser, `Gupta ${suffix}`);
  const sharma = await vendor(sharmaUser, `Sharma ${suffix}`);
  const store = (type, vendorId, name, status = "active") =>
    one(
      `INSERT INTO stores (source_type, vendor_id, service_area_id, name, address_line, status, is_accepting_orders)
       VALUES ($1, $2, $3, $4, 'Main road', $5, $6) RETURNING id`,
      [type, vendorId, areaId, name, status, status === "active"]
    );
  ids.hub = await store("hub", null, `Hub ${suffix}`);
  ids.guptaStore = await store("partner_store", gupta, `Gupta Kirana ${suffix}`);
  ids.sharmaStore = await store("partner_store", sharma, `Sharma Store ${suffix}`);
  ids.closedStore = await store("partner_store", gupta, `Old shop ${suffix}`, "closed");

  const categoryId = await one(
    `INSERT INTO categories (name, slug) VALUES ($1, $2) RETURNING id`,
    [`Listing Dairy ${suffix}`, `listing-dairy-${suffix}`]
  );
  ids.product = await one(
    `INSERT INTO products (category_id, name, slug) VALUES ($1, $2, $3) RETURNING id`,
    [categoryId, `Listing Milk ${suffix}`, `listing-milk-${suffix}`]
  );
  ids.variant = await one(
    `INSERT INTO product_variants (product_id, name, sku, base_unit, unit_quantity)
     VALUES ($1, '500 ml', $2, 'ml', 500) RETURNING id`,
    [ids.product, `LMILK-${suffix}`.toUpperCase()]
  );

  server = await startApi(app);
});

after(async () => {
  if (server) await server.close();
  if (database) await database.rollback();
});

const as = (who) => (method, path, body) => server.api(method, path, body, tokens[who]);
const admin = as("admin");
const gupta = as("gupta");
const sharma = as("sharma");

test("store listings", async (t) => {
  let hubListing;
  let guptaListing;

  await t.test("a hub counts stock; a partner store marks items available by hand", async () => {
    const hub = await admin("POST", `/admin/stores/${ids.hub}/listings`, {
      variantId: ids.variant, pricePaise: 2800, mrpPaise: 3000,
    });
    assert.equal(hub.status, 201, JSON.stringify(hub.body));
    hubListing = hub.body.data;
    assert.equal(hubListing.stockMode, "tracked");
    assert.equal(hubListing.pricePaise, 2800);
    assert.equal(hubListing.isSellable, false, "the product is still hidden");

    const partner = await admin("POST", `/admin/stores/${ids.guptaStore}/listings`, {
      variantId: ids.variant, pricePaise: 2900,
    });
    assert.equal(partner.status, 201);
    guptaListing = partner.body.data;
    assert.equal(guptaListing.stockMode, "untracked");
  });

  await t.test("prices are whole paise and never above MRP", async () => {
    const above = await admin("POST", `/admin/stores/${ids.sharmaStore}/listings`, {
      variantId: ids.variant, pricePaise: 3100, mrpPaise: 3000,
    });
    assert.equal(above.status, 400);
    assert.equal(above.body.error.fields[0].field, "pricePaise");

    const rupees = await admin("POST", `/admin/stores/${ids.sharmaStore}/listings`, {
      variantId: ids.variant, pricePaise: 28.5,
    });
    assert.equal(rupees.status, 400, "paise must be a whole number");

    const raise = await admin("PATCH", `/admin/listings/${hubListing.id}`, { pricePaise: 3200 });
    assert.equal(raise.status, 400, "the stored MRP still applies");

    const duplicate = await admin("POST", `/admin/stores/${ids.hub}/listings`, {
      variantId: ids.variant, pricePaise: 2700,
    });
    assert.equal(duplicate.status, 409);

    const closed = await admin("POST", `/admin/stores/${ids.closedStore}/listings`, {
      variantId: ids.variant, pricePaise: 2700,
    });
    assert.equal(closed.status, 409);
  });

  await t.test("customers can buy only when product, pack, listing and store are all on", async () => {
    await database.client.query("UPDATE products SET is_active = TRUE WHERE id = $1", [ids.product]);
    const empty = await admin("GET", `/admin/listings/${hubListing.id}`);
    assert.equal(empty.body.data.isSellable, false, "the hub counts stock and has none yet");

    await admin("POST", `/admin/listings/${hubListing.id}/stock-movements`, {
      type: "opening_balance", quantity: 10, reason: "First count",
    });
    const live = await admin("GET", `/admin/listings/${hubListing.id}`);
    assert.equal(live.body.data.isSellable, true);

    const out = await admin("PATCH", `/admin/listings/${hubListing.id}`, { isAvailable: false });
    assert.equal(out.body.data.isSellable, false);
    await admin("PATCH", `/admin/listings/${hubListing.id}`, { isAvailable: true });
  });

  await t.test("a vendor manages only their own store's listings", async () => {
    const mine = await gupta("GET", "/vendor/listings");
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.data.map((l) => l.id), [guptaListing.id]);

    const price = await gupta("PATCH", `/vendor/listings/${guptaListing.id}`, { pricePaise: 2750, isAvailable: false });
    assert.equal(price.status, 200, JSON.stringify(price.body));
    assert.equal(price.body.data.pricePaise, 2750);

    assert.equal((await sharma("PATCH", `/vendor/listings/${guptaListing.id}`, { pricePaise: 1 })).status, 404);
    assert.equal((await gupta("PATCH", `/vendor/listings/${hubListing.id}`, { pricePaise: 1 })).status, 404);
    assert.equal(
      (await gupta("PATCH", `/vendor/listings/${guptaListing.id}`, { stockMode: "tracked" })).status,
      400,
      "how stock is counted stays with the admin"
    );

    const own = await sharma("POST", `/vendor/stores/${ids.sharmaStore}/listings`, { variantId: ids.variant, pricePaise: 2600 });
    assert.equal(own.status, 201);
    const other = await sharma("POST", `/vendor/stores/${ids.guptaStore}/listings`, { variantId: ids.variant, pricePaise: 2600 });
    assert.equal(other.status, 404);
    assert.equal((await sharma("GET", "/admin/listings")).status, 403);
  });

  await t.test("price changes are in the audit log with who made them", async () => {
    const log = await admin("GET", `/admin/audit-logs?entityType=store_listing&entityId=${guptaListing.id}`);
    const change = log.body.data.find((a) => a.action === "store_listing.update");
    assert.equal(change.actorName, "Test gupta");
    assert.equal(change.beforeData.pricePaise, 2900);
    assert.equal(change.afterData.pricePaise, 2750);
  });

  await t.test("admins filter listings and see counts on stores", async () => {
    const byStore = await admin("GET", `/admin/listings?storeId=${ids.hub}`);
    assert.deepEqual(byStore.body.data.map((l) => l.id), [hubListing.id]);

    const bySku = await admin("GET", `/admin/listings?search=${encodeURIComponent(`LMILK-${suffix}`)}&isAvailable=true`);
    assert.equal(bySku.body.meta.total, 2, "hub and Sharma; Gupta marked it out of stock");

    const store = await admin("GET", `/admin/stores/${ids.hub}`);
    assert.equal(store.body.data.activeListingCount, 1);

    const picker = await admin("GET", `/admin/variants?search=${encodeURIComponent(`Listing Milk ${suffix}`)}`);
    assert.equal(picker.body.data[0].id, ids.variant);
    assert.equal(picker.body.data[0].productName, `Listing Milk ${suffix}`);
  });
});
