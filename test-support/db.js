/**
 * Helpers for tests that use a real PostgreSQL database (RUN_DB_TESTS=1).
 *
 * Everything runs inside one transaction that is rolled back when the tests
 * finish, so the database is left exactly as it was. The app's own
 * transactions become savepoints inside it. Never point these at production.
 */
require("dotenv").config({ quiet: true });
process.env.NODE_ENV = "test";

const { Client } = require("pg");
const db = require("../src/config/db");
const limiters = require("../src/middlewares/rateLimit.middleware");

async function startRolledBackDatabase() {
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: local ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  await client.query("BEGIN");

  let depth = 0;
  const txClient = {
    query(text, params) {
      if (text === "BEGIN") return client.query(`SAVEPOINT app_${++depth}`);
      if (text === "COMMIT") return client.query(`RELEASE SAVEPOINT app_${depth--}`);
      if (text === "ROLLBACK") return client.query(`ROLLBACK TO SAVEPOINT app_${depth--}`);
      return client.query(text, params);
    },
    release() {},
  };
  db.setPoolForTests({
    query: (text, params) => client.query(text, params),
    connect: async () => txClient,
    end: async () => {},
  });

  return {
    client,
    async rollback() {
      await client.query("ROLLBACK");
      await client.end();
    },
  };
}

/** A random valid Indian mobile number, in stored form. */
function randomPhone() {
  return `+919${Math.floor(Math.random() * 1e9).toString().padStart(9, "0")}`;
}

/** These tests make many sign-ins from one address; clear the per-IP limits. */
function resetRateLimits() {
  for (const limiter of Object.values(limiters)) {
    for (const key of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) limiter.resetKey(key);
  }
}

/** Start the app on a free port and return a small JSON client for it. */
async function startApi(app) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;

  async function api(method, path, body, token) {
    resetRateLimits();
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  /** Send a file as the request body (image uploads). */
  async function upload(method, path, buffer, contentType, token) {
    resetRateLimits();
    const headers = { "Content-Type": contentType };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(base + path, { method, headers, body: buffer });
    return { status: response.status, body: await response.json() };
  }

  return { api, upload, close: () => new Promise((resolve) => server.close(resolve)) };
}

module.exports = { startRolledBackDatabase, startApi, randomPhone };
