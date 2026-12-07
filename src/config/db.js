const { Pool } = require("pg");
const { readFileSync } = require("node:fs");
const env = require("./env");

let pool = null;

// Connections kept open even when the server is quiet.
const WARM_CONNECTIONS = 2;

function sslConfig(databaseUrl = env.databaseUrl, caFile = env.databaseSslCaFile) {
  const hostname = new URL(databaseUrl).hostname;
  if (hostname === "localhost" || hostname === "127.0.0.1") return false;
  return {
    rejectUnauthorized: true,
    ...(caFile ? { ca: readFileSync(caFile, "utf8") } : {}),
  };
}

function getPool() {
  if (!env.databaseUrl) {
    throw new Error("DATABASE_URL is not configured in environment variables");
  }

  if (!pool) {
    pool = new Pool({
      connectionString: env.databaseUrl,
      ssl: sslConfig(),
      // Opening a connection to a hosted database takes 0.5–3 s (TLS), far
      // longer than a query. Keep a few connections open between requests
      // instead of closing them after 10 s idle (the pg default), and send
      // TCP keep-alives so the network does not drop them silently.
      min: WARM_CONNECTIONS,
      idleTimeoutMillis: 10 * 60 * 1000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10 * 1000,
    });
    // An idle connection closed by the server must not crash the process;
    // the pool drops it and opens a new one when needed.
    pool.on("error", (err) => {
      console.error("PostgreSQL idle connection error:", err.message);
    });
  }

  return pool;
}

async function query(text, params) {
  return getPool().query(text, params);
}

/**
 * Run `fn(client)` inside one transaction: COMMIT if it resolves, ROLLBACK if
 * it throws. Use the client it is given for every query that must be atomic.
 */
async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Tests only: route every query through a given pool-like object. */
function setPoolForTests(testPool) {
  pool = testPool;
}

/**
 * Verify PostgreSQL connection on server startup.
 */
async function connectDB() {
  const activePool = getPool();
  // Open the warm connections now, so the first requests do not wait for them.
  const clients = await Promise.all(Array.from({ length: WARM_CONNECTIONS }, () => activePool.connect()));
  const result = await clients[0].query("SELECT NOW() AS connected_at");
  clients.forEach((client) => client.release());
  console.log("PostgreSQL connected at:", result.rows[0].connected_at);
  return {
    connected: true,
    connectedAt: result.rows[0].connected_at,
  };
}

module.exports = { getPool, query, withTransaction, connectDB, setPoolForTests, sslConfig };
