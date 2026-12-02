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

module.exports = { getPool, query, connectDB };
