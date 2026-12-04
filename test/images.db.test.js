// Product and category pictures against a real database, with files kept in
// memory instead of real storage. Runs only with RUN_DB_TESTS=1; everything is rolled back.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

// Set before the app loads its configuration, so no test ever reaches real storage.
process.env.STORAGE_DRIVER = "memory";
process.env.IMAGE_MAX_BYTES = "2048";
process.env.IMAGE_MAX_PER_PRODUCT = "3";

const assert = require("node:assert/strict");
const { startRolledBackDatabase, startApi, randomPhone } = require("../test-support/db");
const { signAccessToken } = require("../src/utils/jwt");
const app = require("../src/app");

let database;
let server;
let adminToken;
let customerToken;
const suffix = Date.now().toString(36);

// The smallest bodies that start like each file type; only the first bytes are checked.
const pad = (bytes) => Buffer.concat([Buffer.from(bytes), Buffer.alloc(32)]);
const PNG = pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = pad([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(32)]);

before(async () => {
  database = await startRolledBackDatabase();
  const { client } = database;
  const signedIn = async (role, appName) => {
    const user = await client.query(
      `INSERT INTO users (name, phone, password_hash, role, is_active)
       VALUES ($1, $2, 'not-a-real-hash', $3, TRUE) RETURNING id`,
      [`Test ${role}`, randomPhone(), role]
    );
    const session = await client.query(
      `INSERT INTO auth_sessions (user_id, refresh_token_hash, app, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 day') RETURNING id`,
      [user.rows[0].id, `images-${role}-${suffix}`, appName]
    );
    return signAccessToken({ userId: user.rows[0].id, sessionId: session.rows[0].id, role });
  };
  adminToken = await signedIn("super_admin", "admin");
  customerToken = await signedIn("customer", "customer");
  server = await startApi(app);
});

after(async () => {
  if (server) await server.close();
  if (database) await database.rollback();
});

const api = (method, path, body, token = adminToken) => server.api(method, path, body, token);
const upload = (method, path, buffer, type, token = adminToken) => server.upload(method, path, buffer, type, token);

test("catalogue images", async (t) => {
  let category;
  let product;
  let images;

  await t.test("set up a category and a live product", async () => {
    category = (await api("POST", "/admin/categories", { name: `Image Dairy ${suffix}` })).body.data;
    assert.equal(category.imageUrl, null);
    const created = await api("POST", "/admin/products", {
      categoryId: category.id,
      name: `Image Milk ${suffix}`,
      variants: [{ baseUnit: "ml", unitQuantity: 500 }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    product = created.body.data;
    assert.deepEqual(product.images, []);
    assert.equal(product.imageUrl, null);
    assert.equal((await api("POST", `/admin/products/${product.id}/status`, { isActive: true })).status, 200);
  });

  await t.test("a product gets several pictures; the first is the main one", async () => {
    const first = await upload("POST", `/admin/products/${product.id}/images`, PNG, "image/png");
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await upload("POST", `/admin/products/${product.id}/images`, JPEG, "image/jpeg");
    assert.equal(second.status, 201);
    images = second.body.data.images;
    assert.equal(images.length, 2);
    assert.deepEqual(images.map((i) => i.contentType), ["image/png", "image/jpeg"]);
    assert.deepEqual(images.map((i) => i.sortOrder), [0, 1]);
    assert.match(images[0].url, new RegExp(`^https://storage\\.test/products/${product.id}/[0-9a-f-]+\\.png$`));
    assert.equal(images[0].storageKey, undefined, "storage keys stay internal");
    assert.equal(second.body.data.imageUrl, images[0].url);

    const list = await api("GET", `/admin/products?search=${encodeURIComponent(product.name)}`);
    assert.equal(list.body.data[0].imageUrl, images[0].url, "lists carry the main picture");
  });

  await t.test("the file type is read from the file, and size and count are limited", async () => {
    const path = `/admin/products/${product.id}/images`;
    const fake = await upload("POST", path, Buffer.from("<html>not a picture, whatever the header says</html>"), "image/png");
    assert.equal(fake.status, 415);
    assert.equal(fake.body.error.code, "UNSUPPORTED_IMAGE");
    assert.equal((await upload("POST", path, PNG, "application/pdf")).status, 415);
    assert.equal((await api("POST", path, { url: "https://example.com/a.png" })).status, 415);

    const big = await upload("POST", path, Buffer.concat([PNG, Buffer.alloc(4096)]), "image/png");
    assert.equal(big.status, 413);

    const mislabelled = await upload("POST", path, WEBP, "image/png");
    assert.equal(mislabelled.status, 201);
    images = mislabelled.body.data.images;
    assert.equal(images[2].contentType, "image/webp", "saved as what it really is");

    const tooMany = await upload("POST", path, PNG, "image/png");
    assert.equal(tooMany.status, 409);
    assert.equal((await api("GET", `/admin/products/${product.id}`)).body.data.images.length, 3);
  });

  await t.test("reordering changes the main picture; deleting removes one", async () => {
    const path = `/admin/products/${product.id}/images`;
    const [a, b, c] = images.map((i) => i.id);
    const partial = await api("PUT", `${path}/order`, { imageIds: [b, a] });
    assert.equal(partial.status, 400, "every picture must be listed");

    const moved = await api("PUT", `${path}/order`, { imageIds: [c, a, b] });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual(moved.body.data.images.map((i) => i.id), [c, a, b]);
    assert.equal(moved.body.data.imageUrl, images[2].url);

    const removed = await api("DELETE", `${path}/${c}`);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.deepEqual(removed.body.data.images.map((i) => i.id), [a, b]);
    assert.equal(removed.body.data.imageUrl, images[0].url);
    assert.equal((await api("DELETE", `${path}/${c}`)).status, 404);

    const other = await api("POST", "/admin/products", { categoryId: category.id, name: `Other ${suffix}` });
    const wrongProduct = await api("DELETE", `/admin/products/${other.body.data.id}/images/${a}`);
    assert.equal(wrongProduct.status, 404, "a picture is only deleted through its own product");
  });

  await t.test("a category has one picture, which can be replaced or removed", async () => {
    const path = `/admin/categories/${category.id}/image`;
    const set = await upload("PUT", path, PNG, "image/png");
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const firstUrl = set.body.data.imageUrl;
    assert.match(firstUrl, new RegExp(`^https://storage\\.test/categories/${category.id}/`));

    const replaced = await upload("PUT", path, JPEG, "image/jpeg");
    assert.notEqual(replaced.body.data.imageUrl, firstUrl);
    assert.match(replaced.body.data.imageUrl, /\.jpg$/);

    const publicList = (await api("GET", "/categories", undefined, null)).body.data;
    assert.equal(publicList.find((c) => c.id === category.id).imageUrl, replaced.body.data.imageUrl);

    const removed = await api("DELETE", path);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.data.imageUrl, null);
    assert.equal((await api("DELETE", path)).status, 409);
  });

  await t.test("customers see the pictures when browsing a shop and searching", async () => {
    const { client } = database;
    const one = async (sql, params) => (await client.query(sql, params)).rows[0].id;
    const areaId = await one(
      `INSERT INTO service_areas (name, slug, state, is_active) VALUES ($1, $2, 'Uttar Pradesh', TRUE) RETURNING id`,
      [`Image Town ${suffix}`, `image-town-${suffix}`]
    );
    const zoneId = await one(
      `INSERT INTO zones (service_area_id, name, zone_type, delivery_mode, is_active)
       VALUES ($1, 'Ward 1', 'town', 'on_demand', TRUE) RETURNING id`,
      [areaId]
    );
    const vendorUser = await one(
      `INSERT INTO users (name, phone, password_hash, role, is_active)
       VALUES ('Image vendor', $1, 'not-a-real-hash', 'vendor', TRUE) RETURNING id`,
      [randomPhone()]
    );
    const vendorId = await one(
      `INSERT INTO vendors (user_id, business_name, owner_name, phone, status)
       VALUES ($1, $2, 'Owner', '+919000000004', 'active') RETURNING id`,
      [vendorUser, `Image Traders ${suffix}`]
    );
    const storeId = await one(
      `INSERT INTO stores (source_type, vendor_id, service_area_id, name, address_line, status, is_accepting_orders)
       VALUES ('partner_store', $1, $2, $3, 'Main road', 'active', TRUE) RETURNING id`,
      [vendorId, areaId, `Image Kirana ${suffix}`]
    );
    await client.query("INSERT INTO store_service_zones (store_id, zone_id) VALUES ($1, $2)", [storeId, zoneId]);
    await client.query(
      `INSERT INTO store_listings (store_id, variant_id, price_paise, is_available, stock_mode)
       VALUES ($1, $2, 2800, TRUE, 'untracked')`,
      [storeId, product.variants[0].id]
    );
    await upload("PUT", `/admin/categories/${category.id}/image`, PNG, "image/png");

    const expected = [images[0].url, images[1].url];
    const shelf = await api("GET", `/stores/${storeId}/products`, undefined, null);
    assert.equal(shelf.status, 200, JSON.stringify(shelf.body));
    assert.equal(shelf.body.data[0].imageUrl, expected[0]);
    assert.deepEqual(shelf.body.data[0].imageUrls, expected);

    const found = await api("GET", `/search?q=${encodeURIComponent(`Image Milk ${suffix}`)}&zoneId=${zoneId}`, undefined, null);
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.equal(found.body.data[0].imageUrl, expected[0]);

    const shop = await api("GET", `/stores/${storeId}`, undefined, null);
    assert.match(shop.body.data.categories[0].imageUrl, /^https:\/\/storage\.test\/categories\//);
  });

  await t.test("only the Super Admin changes pictures, and every change is audited", async () => {
    const denied = await upload("POST", `/admin/products/${product.id}/images`, PNG, "image/png", customerToken);
    assert.equal(denied.status, 403);
    assert.equal((await upload("PUT", `/admin/categories/${category.id}/image`, PNG, "image/png", customerToken)).status, 403);

    const productLog = await api("GET", `/admin/audit-logs?entityType=product&entityId=${product.id}&pageSize=50`);
    const actions = productLog.body.data.map((a) => a.action);
    assert.equal(actions.filter((a) => a === "product_image.create").length, 3);
    assert.ok(actions.includes("product_image.reorder"));
    assert.ok(actions.includes("product_image.delete"));

    const categoryLog = await api("GET", `/admin/audit-logs?entityType=category&entityId=${category.id}&pageSize=50`);
    const categoryActions = categoryLog.body.data.map((a) => a.action);
    assert.equal(categoryActions.filter((a) => a === "category.image_set").length, 3);
    assert.ok(categoryActions.includes("category.image_remove"));
  });
});
