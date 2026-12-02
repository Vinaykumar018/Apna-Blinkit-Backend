/**
 * Minimal SQL migration runner (docs: "Use migrations for every schema change").
 *
 * - Migrations are plain .sql files in ./migrations, applied in file-name order.
 * - Each file runs in its own transaction and is recorded in schema_migrations
 *   with a checksum, so an edited (already applied) migration is detected.
 * - An advisory lock stops two deploys from migrating at the same time.
 * - Never edit a migration that has been applied anywhere; add a new file.
 *
 * Usage: npm run migrate           apply pending migrations
 *        npm run migrate -- status list applied and pending migrations
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const env = require("../config/env");
const { getPool } = require("../config/db");

const MIGRATIONS_DIR = path.join(__dirname, "migrations");
const LOCK_ID = 727274; // any constant number shared by every runner of this app

function readMigrationFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
    .sort()
    .map((file) => {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      return { name: file, sql, checksum: checksumOf(sql) };
    });
}

/**
 * Checksum of a migration's text. Line endings are normalised first, so a file
 * that git checks out with Windows (CRLF) endings is not mistaken for an edit.
 */
function checksumOf(sql) {
  return crypto.createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

/** Compare files on disk with what the database has applied. */
async function getMigrationState(client) {
  await ensureMigrationsTable(client);
  const files = readMigrationFiles();
  const { rows } = await client.query("SELECT name, checksum FROM schema_migrations");
  const applied = new Map(rows.map((row) => [row.name, row.checksum]));

  const changed = files.filter((f) => applied.has(f.name) && applied.get(f.name) !== f.checksum);
  const pending = files.filter((f) => !applied.has(f.name));
  return { files, applied, changed, pending };
}

async function migrate({ log = console.log } = {}) {
  const client = await getPool().connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    const { changed, pending } = await getMigrationState(client);

    if (changed.length > 0) {
      throw new Error(
        `Applied migrations were edited: ${changed.map((f) => f.name).join(", ")}. ` +
          "Restore the original files and add a new migration instead."
      );
    }
    if (pending.length === 0) {
      log("Database is up to date.");
      return [];
    }

    for (const migration of pending) {
      log(`Applying ${migration.name} ...`);
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [
          migration.name,
          migration.checksum,
        ]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`${migration.name} failed and was rolled back: ${err.message}`);
      }
    }
    log(`Applied ${pending.length} migration(s).`);
    return pending.map((f) => f.name);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
    client.release();
  }
}

/** Used at server start: refuse to run against an out-of-date schema. */
async function assertSchemaUpToDate() {
  const client = await getPool().connect();
  try {
    const { changed, pending } = await getMigrationState(client);
    if (changed.length > 0 || pending.length > 0) {
      throw new Error(
        "Database schema is not up to date " +
          `(pending: ${pending.map((f) => f.name).join(", ") || "none"}; ` +
          `edited: ${changed.map((f) => f.name).join(", ") || "none"}). Run: npm run migrate`
      );
    }
  } finally {
    client.release();
  }
}

async function printStatus() {
  const client = await getPool().connect();
  try {
    const { files, applied, changed } = await getMigrationState(client);
    for (const f of files) {
      const state = !applied.has(f.name) ? "pending" : changed.includes(f) ? "EDITED" : "applied";
      console.log(`${state.padEnd(8)} ${f.name}`);
    }
  } finally {
    client.release();
  }
}

if (require.main === module) {
  env.assertValidEnv();
  const run = process.argv[2] === "status" ? printStatus() : migrate();
  run
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => getPool().end().catch(() => {}));
}

module.exports = { migrate, assertSchemaUpToDate, readMigrationFiles, checksumOf };
