// A two-connection race against an isolated schema. Unlike the rolled-back API
// fixtures, this gives both transactions committed shared stock to contend for.
const { test, before, after } = require("node:test");

if (process.env.RUN_DB_TESTS !== "1") {
  test("database tests (set RUN_DB_TESTS=1 to run)", { skip: true }, () => {});
  return;
}

require("dotenv").config({ quiet: true });
process.env.NODE_ENV = "test";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Client, Pool } = require("pg");
const db = require("../src/config/db");
const env = require("../src/config/env");
const { recordMovement } = require("../src/modules/inventory/inventory.service");

const schema = `stock_race_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
let admin;
let pool;
let storeId;
let variantId;

async function connectInSchema() {
  return pool.connect();
}

before(async () => {
  admin = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: db.sslConfig(process.env.DATABASE_URL, env.databaseSslCaFile),
  });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  try {
    // LIKE INCLUDING ALL copies the production checks, defaults and unique
    // indexes. Foreign keys and triggers are intentionally omitted in this
    // throwaway schema; the stock lock/check path is the subject of this test.
    for (const table of ["store_listings", "inventory_balances", "stock_movements"]) {
      await admin.query(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING ALL)`);
    }
    storeId = randomUUID();
    variantId = randomUUID();
    await admin.query(
      `INSERT INTO "${schema}".store_listings (store_id, variant_id, price_paise, stock_mode)
       VALUES ($1, $2, 100, 'tracked')`,
      [storeId, variantId],
    );
    await admin.query(
      `INSERT INTO "${schema}".inventory_balances (store_id, variant_id, on_hand, reserved)
       VALUES ($1, $2, 1, 0)`,
      [storeId, variantId],
    );
  } catch (error) {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    throw error;
  }

  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: db.sslConfig(process.env.DATABASE_URL, env.databaseSslCaFile),
    min: 0,
    max: 4,
  });
});

after(async () => {
  if (pool) await pool.end();
  if (admin) {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await admin.end();
  }
});

test("two concurrent reservations cannot hold the same last pack", async () => {
  const ready = [];
  let releaseTogether;
  const barrier = new Promise((resolve) => {
    releaseTogether = resolve;
  });

  async function reserveOnePack() {
    const client = await connectInSchema();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL search_path TO "${schema}", public`);
      const { rows } = await client.query("SELECT pg_backend_pid() AS pid");
      ready.push(rows[0].pid);
      if (ready.length === 2) releaseTogether();
      await barrier;

      const movementId = await recordMovement(client, {
        storeId,
        variantId,
        type: "reservation",
        reservedChange: 1,
        reason: "Concurrent checkout stock hold",
        referenceType: "test",
      });
      await client.query("COMMIT");
      return movementId;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  const results = await Promise.allSettled([reserveOnePack(), reserveOnePack()]);
  assert.equal(new Set(ready).size, 2, "the reservations used two PostgreSQL connections");
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.equal(rejected.reason.code, "INSUFFICIENT_STOCK");

  const client = await connectInSchema();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    const { rows: balances } = await client.query(
      "SELECT on_hand, reserved FROM inventory_balances WHERE store_id=$1 AND variant_id=$2",
      [storeId, variantId],
    );
    const { rows: movements } = await client.query(
      "SELECT COUNT(*)::int AS count FROM stock_movements WHERE store_id=$1 AND variant_id=$2",
      [storeId, variantId],
    );
    assert.deepEqual(balances[0], { on_hand: 1, reserved: 1 });
    assert.equal(movements[0].count, 1, "only the successful hold is recorded");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
});
