const { Pool } = require("pg");
const env = require("./env");

let pool = null;

function getPool() {
  if (!env.databaseUrl) {
    throw new Error("DATABASE_URL is not configured in environment variables");
  }

  if (!pool) {
    const isLocal =
      env.databaseUrl.includes("localhost") ||
      env.databaseUrl.includes("127.0.0.1");

    pool = new Pool({
      connectionString: env.databaseUrl,
      ssl: isLocal ? false : { rejectUnauthorized: false },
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
  const result = await activePool.query("SELECT NOW() AS connected_at");
  console.log("PostgreSQL connected at:", result.rows[0].connected_at);
  return {
    connected: true,
    connectedAt: result.rows[0].connected_at,
  };
}

module.exports = { getPool, query, withTransaction, connectDB, setPoolForTests };
