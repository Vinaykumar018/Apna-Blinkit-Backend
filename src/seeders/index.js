const bcrypt = require("bcryptjs");
const env = require("../config/env");
const { query, getPool } = require("../config/db");
const { DEFAULT_CATEGORIES } = require("../modules/category/category.modal");
const { SERVICEABLE_TOWNS } = require("../modules/vendor/vendor.modal");

async function ensureBaseTables() {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(180) UNIQUE,
      phone VARCHAR(20) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role VARCHAR(30) NOT NULL CHECK (role IN ('customer', 'vendor', 'delivery_partner', 'super_admin')),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL UNIQUE,
      slug VARCHAR(120) NOT NULL UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS serviceable_areas (
      id SERIAL PRIMARY KEY,
      town VARCHAR(100) NOT NULL UNIQUE,
      state VARCHAR(100) NOT NULL DEFAULT 'Uttar Pradesh',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function toSlug(name) {
  return name.toLowerCase().trim().replace(/\s+/g, "-");
}

async function seedSuperAdmin() {
  const { name, email, phone, password } = env.adminSeed;
  const passwordHash = await bcrypt.hash(password, 10);

  const result = await query(
    `
      INSERT INTO users (name, email, phone, password_hash, role, is_active)
      VALUES ($1, $2, $3, $4, 'super_admin', TRUE)
      ON CONFLICT DO NOTHING
      RETURNING id, name, email, phone, role;
    `,
    [name, email, phone, passwordHash]
  );

  return result.rows[0] || null;
}

async function seedCategories() {
  let inserted = 0;
  for (const name of DEFAULT_CATEGORIES) {
    const res = await query(
      `
        INSERT INTO categories (name, slug, is_active)
        VALUES ($1, $2, TRUE)
        ON CONFLICT (slug) DO NOTHING
        RETURNING id;
      `,
      [name, toSlug(name)]
    );
    inserted += res.rowCount;
  }
  return inserted;
}

async function seedServiceableAreas() {
  let inserted = 0;
  for (const town of SERVICEABLE_TOWNS) {
    const res = await query(
      `
        INSERT INTO serviceable_areas (town, state, is_active)
        VALUES ($1, 'Uttar Pradesh', TRUE)
        ON CONFLICT (town) DO NOTHING
        RETURNING id;
      `,
      [town]
    );
    inserted += res.rowCount;
  }
  return inserted;
}

async function runSeeders() {
  env.assertValidEnv({ forSeeder: true });
  await ensureBaseTables();
  const admin = await seedSuperAdmin();
  const categoriesAdded = await seedCategories();
  const areasAdded = await seedServiceableAreas();

  const summary = {
    superAdminSeeded: Boolean(admin),
    categoriesAdded,
    areasAdded,
  };
  console.log("Seed completed:", summary);
  return summary;
}

if (require.main === module) {
  runSeeders()
    .catch((err) => {
      console.error("Seeder failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await getPool().end().catch(() => {});
    });
}

module.exports = { runSeeders, ensureBaseTables };
