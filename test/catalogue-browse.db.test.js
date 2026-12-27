// Customer browsing, shop-first (D-026): shops for a zone, a shop's products,
// and search across shops. Runs only with RUN_DB_TESTS=1; everything is rolled back.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { startRolledBackDatabase, startApi, randomPhone } = require("../test-support/db");
const app = require("../src/app");

let database;
let server;
const ids = {};
const suffix = Date.now().toString(36);

before(async () => {
  database = await startRolledBackDatabase();
  const { client } = database;
  const one = async (sql, params) => (await client.query(sql, params)).rows[0].id;

  const areaId = await one(
    `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', TRUE) RETURNING id`,
    [`Browse Town ${suffix}`, `browse-town-${suffix}`]
  );
  const zone = (name, isActive) =>
    one(
      `INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, is_active)
       VALUES ($1, $2, 'town', 'on_demand', $3) RETURNING id`,
      [areaId, name, isActive]
    );
  ids.zone = await zone("Ward 1", true);
  ids.otherZone = await zone("Ward 2", true);
  ids.offZone = await zone("Ward 3", false);

  const vendorUser = await one(
    `INSERT INTO users (name, phone, password_hash, role, is_active)
     VALUES ('Browse vendor', $1, 'not-a-real-hash', 'vendor', TRUE) RETURNING id`,
    [randomPhone()]
  );
  const vendorId = await one(
    `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
     VALUES ($1, $2, 'Owner', '+919000000003', 'active') RETURNING id`,
    [vendorUser, `Browse Traders ${suffix}`]
  );
  const store = async (name, zoneId, { accepting = true, status = "active" } = {}) => {
    const id = await one(
      `INSERT INTO stores (source_type, vendor_id, service_area_id, name, address_line, status, is_accepting_orders)
       VALUES ('partner_store', $1, $2, $3, 'Main road', $4, $5) RETURNING id`,
      [vendorId, areaId, name, status, accepting]
    );
    await client.query("INSERT INTO store_service_zones (store_id, zone_id) VALUES ($1, $2)", [id, zoneId]);
    // Open all day, every day, so "open now" does not depend on when the test runs.
    // 24:00 is the end of the day; 23:59 would leave the shop closed in the last minute.
    await client.query(
      `INSERT INTO store_hours (store_id, day_of_week, opens_at, closes_at)
       SELECT $1, d, '00:00', '24:00' FROM generate_series(0, 6) d`,
      [id]
    );
    return id;
  };
  ids.ramesh = await store(`Ramesh Kirana ${suffix}`, ids.zone);
  ids.gupta = await store(`Gupta Store ${suffix}`, ids.zone, { accepting: false });
  ids.far = await store(`Far Shop ${suffix}`, ids.otherZone);
  ids.empty = await store(`Empty Shop ${suffix}`, ids.zone);
  ids.pending = await store(`New Shop ${suffix}`, ids.zone, { accepting: false, status: "pending" });

  const category = (name, parentId = null) =>
    one(`INSERT INTO categories (name, slug, parent_id) VALUES ($1, $2, $3) RETURNING id`, [
      `${name} ${suffix}`,
      `${name.toLowerCase().replace(/ /g, "-")}-${suffix}`,
      parentId,
    ]);
  ids.dairy = await category("Browse Dairy");
  ids.staples = await category("Browse Staples");
  ids.atta = await category("Browse Atta", ids.staples);

  const product = (categoryId, name, { brand = null, aliases = [], active = true } = {}) =>
    one(
      `INSERT INTO products (category_id, name, slug, brand, search_aliases, is_active)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [categoryId, `${name} ${suffix}`, `${name.toLowerCase().replace(/ /g, "-")}-${suffix}`, brand, aliases, active]
    );
  const pack = (productId, name, unit, qty, sortOrder) =>
    one(
      `INSERT INTO product_variants (product_id, name, sku, base_unit, unit_quantity, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [productId, name, `B${sortOrder}-${randomUUID().slice(0, 8)}`.toUpperCase(), unit, qty, sortOrder]
    );
  ids.milk = await product(ids.dairy, "Browse Milk", { brand: `Parag${suffix}`, aliases: [`doodh${suffix}`] });
  ids.milkSmall = await pack(ids.milk, "500 ml", "ml", 500, 0);
  ids.milkBig = await pack(ids.milk, "1 l", "l", 1, 1);
  const atta = await product(ids.atta, "Browse Chakki Atta");
  const attaPack = await pack(atta, "5 kg", "kg", 5, 0);
  const hidden = await product(ids.dairy, "Browse Hidden Paneer", { active: false });
  const hiddenPack = await pack(hidden, "200 g", "g", 200, 0);
  const ghee = await product(ids.dairy, "Browse Ghee");
  const gheePack = await pack(ghee, "1 l", "l", 1, 0);
  ids.oil = await product(ids.staples, "Browse Mustard Oil");
  ids.oilPack = await pack(ids.oil, "1 l", "l", 1, 0);

  const list = (storeId, variantId, price, { available = true, mode = "untracked" } = {}) =>
    client.query(
      `INSERT INTO store_listings (store_id, variant_id, price_paise, is_available, stock_mode)
       VALUES ($1, $2, $3, $4, $5)`,
      [storeId, variantId, price, available, mode]
    );
  // Listed in reverse pack order: the API must still sort 500 ml before 1 l.
  await list(ids.ramesh, ids.milkBig, 5400);
  await list(ids.ramesh, ids.milkSmall, 2800);
  await list(ids.ramesh, attaPack, 26000);
  await list(ids.ramesh, hiddenPack, 9000);
  await list(ids.ramesh, gheePack, 60000, { available: false });
  await list(ids.ramesh, ids.oilPack, 18000, { mode: "tracked" });
  await list(ids.gupta, ids.milkSmall, 2700);
  await list(ids.far, ids.milkSmall, 2500);
  await list(ids.pending, ids.milkSmall, 2600);

  server = await startApi(app);
});

after(async () => {
  if (server) await server.close();
  if (database) await database.rollback();
});

// Browsing needs no sign-in.
const get = (path) => server.api("GET", path, undefined, null);

test("customer browsing, shop-first", async (t) => {
  await t.test("shops delivering to the zone, with something to sell", async () => {
    const res = await get(`/stores?zoneId=${ids.zone}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const names = res.body.data.map((s) => s.id);
    assert.deepEqual(names, [ids.ramesh, ids.gupta], "taking orders first; empty, pending and other-zone shops hidden");

    const [ramesh, gupta] = res.body.data;
    assert.equal(ramesh.canOrderNow, true);
    assert.equal(ramesh.itemCount, 3, "two milk packs and the atta");
    assert.deepEqual(ramesh.categoryNames, [`Browse Atta ${suffix}`, `Browse Dairy ${suffix}`]);
    assert.equal(ramesh.opensToday, "00:00");
    assert.equal(gupta.canOrderNow, false, "the shop has switched orders off");
    assert.equal(gupta.isOpenNow, true);
  });

  await t.test("a shop's page: hours and the categories it has items in", async () => {
    const res = await get(`/stores/${ids.ramesh}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.hours.length, 7);
    const categories = Object.fromEntries(res.body.data.categories.map((c) => [c.name, c]));
    assert.equal(categories[`Browse Dairy ${suffix}`].productCount, 1);
    assert.equal(categories[`Browse Atta ${suffix}`].parentId, ids.staples);

    assert.equal((await get(`/stores/${ids.pending}`)).status, 404, "a shop that is not live");
    assert.equal((await get(`/stores/${randomUUID()}`)).status, 404);
  });

  await t.test("each product once per shop, with its packs in order", async () => {
    const res = await get(`/stores/${ids.ramesh}/products`);
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.canOrderNow, true);
    assert.deepEqual(
      res.body.data.map((p) => p.name),
      [`Browse Chakki Atta ${suffix}`, `Browse Milk ${suffix}`],
      "hidden product, unavailable ghee and uncounted-out oil are left out"
    );
    const milk = res.body.data[1];
    assert.equal(milk.brand, `Parag${suffix}`);
    assert.deepEqual(milk.packs.map((p) => [p.name, p.pricePaise]), [["500 ml", 2800], ["1 l", 5400]]);
    assert.ok(milk.packs[0].listingId);
  });

  await t.test("counted stock shows the item only while some is free", async () => {
    await database.client.query(
      "INSERT INTO inventory_balances (store_id, variant_id, on_hand, reserved) VALUES ($1, $2, 3, 3)",
      [ids.ramesh, ids.oilPack]
    );
    const allHeld = await get(`/stores/${ids.ramesh}/products?search=${encodeURIComponent("Mustard")}`);
    assert.equal(allHeld.body.meta.total, 0, "all 3 are held for orders");

    await database.client.query(
      "UPDATE inventory_balances SET on_hand = 5 WHERE store_id = $1 AND variant_id = $2",
      [ids.ramesh, ids.oilPack]
    );
    const free = await get(`/stores/${ids.ramesh}/products?search=${encodeURIComponent("Mustard")}`);
    assert.equal(free.body.meta.total, 1);
  });

  await t.test("category filter includes subcategories; search uses other names too", async () => {
    const staples = await get(`/stores/${ids.ramesh}/products?categoryId=${ids.staples}`);
    assert.deepEqual(staples.body.data.map((p) => p.name).sort(), [
      `Browse Chakki Atta ${suffix}`,
      `Browse Mustard Oil ${suffix}`,
    ]);

    const alias = await get(`/stores/${ids.ramesh}/products?search=doodh${suffix}`);
    assert.deepEqual(alias.body.data.map((p) => p.id), [ids.milk]);
  });

  await t.test("search across shops: one row per shop, with the shop's name", async () => {
    const res = await get(`/search?q=doodh${suffix}&zoneId=${ids.zone}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.data.map((r) => [r.storeName, r.fromPricePaise, r.canOrderNow]),
      [
        [`Ramesh Kirana ${suffix}`, 2800, true],
        [`Gupta Store ${suffix}`, 2700, false],
      ],
      "shops taking orders first; the shop in another zone is not included"
    );
    assert.equal(res.body.data[0].packs.length, 2);

    const brand = await get(`/search?q=Parag${suffix}&zoneId=${ids.zone}`);
    assert.equal(brand.body.meta.total, 2);
    const byName = await get(`/search?q=${encodeURIComponent(`Chakki Atta ${suffix}`)}&zoneId=${ids.zone}`);
    assert.deepEqual(byName.body.data.map((r) => r.storeId), [ids.ramesh]);
    const otherZone = await get(`/search?q=doodh${suffix}&zoneId=${ids.otherZone}`);
    assert.deepEqual(otherZone.body.data.map((r) => r.storeId), [ids.far]);
  });

  await t.test("bad or unserved zones are refused", async () => {
    assert.equal((await get("/stores")).status, 400);
    assert.equal((await get(`/stores?zoneId=${randomUUID()}`)).status, 400);
    const off = await get(`/stores?zoneId=${ids.offZone}`);
    assert.equal(off.status, 409);
    assert.equal(off.body.error.code, "NOT_SERVICEABLE");
    assert.equal((await get(`/search?q=doodh&zoneId=${ids.offZone}`)).status, 409);
    assert.equal((await get(`/search?q=d&zoneId=${ids.zone}`)).status, 400, "at least 2 letters");
    assert.equal((await get("/search?q=doodh")).status, 400, "a zone is required");
  });
});
