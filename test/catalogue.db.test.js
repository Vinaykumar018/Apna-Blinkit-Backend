// Categories, products and pack sizes against a real database.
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
let adminToken;
let customerToken;
const suffix = Date.now().toString(36);

before(async () => {
  database = await startRolledBackDatabase();
  const { client } = database;
  const signedIn = async (role, app) => {
    const user = await client.query(
      `INSERT INTO users (name, phone, password_hash, role, is_active)
       VALUES ($1, $2, 'not-a-real-hash', $3, TRUE) RETURNING id`,
      [`Test ${role}`, randomPhone(), role]
    );
    const session = await client.query(
      `INSERT INTO auth_sessions (user_id, refresh_token_hash, app, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 day') RETURNING id`,
      [user.rows[0].id, `catalogue-${role}-${suffix}`, app]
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

test("catalogue: categories, products and pack sizes", async (t) => {
  let dairy;
  let milkCat;
  let milk;

  await t.test("categories form a two-level tree", async () => {
    const top = await api("POST", "/admin/categories", { name: `Dairy ${suffix}`, sortOrder: 1 });
    assert.equal(top.status, 201, JSON.stringify(top.body));
    dairy = top.body.data;

    const sub = await api("POST", "/admin/categories", { name: `Milk ${suffix}`, parentId: dairy.id });
    assert.equal(sub.status, 201);
    milkCat = sub.body.data;
    assert.equal(milkCat.parentName, dairy.name);

    const third = await api("POST", "/admin/categories", { name: "Too deep", parentId: milkCat.id });
    assert.equal(third.status, 400, "a subcategory cannot have children");

    const loop = await api("PATCH", `/admin/categories/${dairy.id}`, { parentId: dairy.id });
    assert.equal(loop.status, 400);

    const same = await api("POST", "/admin/categories", { name: `Dairy ${suffix}` });
    assert.equal(same.status, 201, "a repeated name gets its own slug");
    assert.notEqual(same.body.data.slug, dairy.slug);
  });

  await t.test("a product starts hidden, with pack sizes named from their size", async () => {
    const res = await api("POST", "/admin/products", {
      categoryId: milkCat.id,
      name: `Toned Milk ${suffix}`,
      brand: "Parag",
      searchAliases: ["Doodh", "milk"],
      variants: [
        { baseUnit: "ml", unitQuantity: 500 },
        { name: "1 litre", baseUnit: "l", unitQuantity: 1, sku: "milk-1l-" + suffix, barcode: "8901234567890" },
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    milk = res.body.data;
    assert.equal(milk.isActive, false);
    assert.deepEqual(milk.searchAliases, ["doodh", "milk"]);
    assert.equal(milk.variants.length, 2);
    assert.equal(milk.variants[0].name, "500 ml");
    assert.match(milk.variants[0].sku, /^TONEDM-[0-9A-F]{4}$/);
    assert.equal(milk.variants[1].sku, `MILK-1L-${suffix}`.toUpperCase());
    assert.equal(milk.variants[1].unitQuantity, 1);

    const dupSku = await api("POST", `/admin/products/${milk.id}/variants`, {
      baseUnit: "l", unitQuantity: 2, sku: milk.variants[1].sku,
    });
    assert.equal(dupSku.status, 400);

    const noPrice = await api("POST", "/admin/products", { categoryId: milkCat.id, name: "X", price: 56 });
    assert.equal(noPrice.status, 400, "prices belong to store listings, not the product");
  });

  await t.test("going live needs an active pack size and an active category", async () => {
    const bare = await api("POST", "/admin/products", { categoryId: milkCat.id, name: `Bare ${suffix}` });
    const notReady = await api("POST", `/admin/products/${bare.body.data.id}/status`, { isActive: true });
    assert.equal(notReady.status, 409);
    assert.equal(notReady.body.error.code, "NOT_READY");
    assert.deepEqual(notReady.body.error.fields.map((f) => f.field), ["variants"]);

    const live = await api("POST", `/admin/products/${milk.id}/status`, { isActive: true });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    assert.equal(live.body.data.isActive, true);
  });

  await t.test("a live product keeps at least one pack size, and its category stays on", async () => {
    const [half, litre] = milk.variants;
    assert.equal((await api("PATCH", `/admin/variants/${half.id}`, { isActive: false })).status, 200);
    const last = await api("PATCH", `/admin/variants/${litre.id}`, { isActive: false });
    assert.equal(last.status, 409);

    const offCategory = await api("PATCH", `/admin/categories/${milkCat.id}`, { isActive: false });
    assert.equal(offCategory.status, 409);
    assert.equal(offCategory.body.error.code, "NOT_READY");

    const offParent = await api("PATCH", `/admin/categories/${dairy.id}`, { isActive: false });
    assert.equal(offParent.status, 409, "its subcategory is still active");
  });

  await t.test("admins find products by name, alias, SKU or category", async () => {
    for (const search of [`Toned Milk ${suffix}`, "doodh", `MILK-1L-${suffix}`]) {
      const res = await api("GET", `/admin/products?search=${encodeURIComponent(search)}`);
      assert.ok(res.body.data.some((p) => p.id === milk.id), `search "${search}"`);
    }
    const byParent = await api("GET", `/admin/products?categoryId=${dairy.id}&isActive=true`);
    assert.deepEqual(byParent.body.data.map((p) => p.id), [milk.id], "a parent category includes its subcategories");
    assert.equal(byParent.body.data[0].variantNames, "1 litre");
  });

  await t.test("only the Super Admin edits the catalogue; apps read active categories", async () => {
    assert.equal((await api("POST", "/admin/products", { categoryId: milkCat.id, name: "Y" }, customerToken)).status, 403);
    assert.equal((await api("GET", "/admin/categories", undefined, customerToken)).status, 403);

    const hidden = await api("POST", "/admin/categories", { name: `Hidden ${suffix}` });
    await api("PATCH", `/admin/categories/${hidden.body.data.id}`, { isActive: false });
    const publicList = (await api("GET", "/categories", undefined, null)).body.data;
    assert.ok(publicList.some((c) => c.id === milkCat.id));
    assert.ok(!publicList.some((c) => c.id === hidden.body.data.id));
  });

  await t.test("every change is in the audit log", async () => {
    const res = await api("GET", `/admin/audit-logs?entityType=product&entityId=${milk.id}`);
    assert.deepEqual(res.body.data.map((a) => a.action).sort(), ["product.activate", "product.create"]);
  });
});
