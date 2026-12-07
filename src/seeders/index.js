/**
 * Development/initial seed data. Tables come from migrations (npm run migrate);
 * this only inserts starting rows and is safe to run more than once.
 */
const bcrypt = require("bcryptjs");
const env = require("../config/env");
const { query, getPool } = require("../config/db");
const { assertSchemaUpToDate } = require("../database/migrate");
const { normalizePhone } = require("../utils/phone");
const { DEFAULT_CATEGORIES } = require("../modules/category/category.modal");

// Starting towns. They are created inactive: the Super Admin switches a town on
// once its zones, stores and riders are ready (docs D-001, D-004).
const SEED_SERVICE_AREAS = [
  { name: "Bilhaur", state: "Uttar Pradesh" },
  { name: "Kannauj", state: "Uttar Pradesh" },
];

function toSlug(name) {
  return name.toLowerCase().trim().replace(/\s+/g, "-");
}

async function seedSuperAdmin() {
  const { name, email, password } = env.adminSeed;
  const phone = normalizePhone(env.adminSeed.phone);
  if (!phone) throw new Error("ADMIN_PHONE must be a valid 10-digit Indian mobile number.");
  const passwordHash = await bcrypt.hash(password, 10);

  const result = await query(
    `
      INSERT INTO users (name, email, phone, password_hash, role, is_active, password_changed_at)
      VALUES ($1, LOWER($2), $3, $4, 'super_admin', TRUE, NOW())
      ON CONFLICT DO NOTHING
      RETURNING id;
    `,
    [name, email, phone, passwordHash]
  );

  return result.rows[0] || null;
}

async function seedCategories() {
  let inserted = 0;
  for (const [index, name] of DEFAULT_CATEGORIES.entries()) {
    const res = await query(
      `
        INSERT INTO categories (name, slug, sort_order, is_active)
        VALUES ($1, $2, $3, TRUE)
        ON CONFLICT (slug) DO NOTHING;
      `,
      [name, toSlug(name), index + 1]
    );
    inserted += res.rowCount;
  }
  return inserted;
}

async function seedServiceAreas() {
  let inserted = 0;
  for (const area of SEED_SERVICE_AREAS) {
    const res = await query(
      `
        INSERT INTO service_areas (name, slug, state, is_active)
        VALUES ($1, $2, $3, FALSE)
        ON CONFLICT (slug) DO NOTHING;
      `,
      [area.name, toSlug(area.name), area.state]
    );
    inserted += res.rowCount;
  }
  return inserted;
}

async function runSeeders() {
  env.assertValidEnv({ forSeeder: true });
  await assertSchemaUpToDate();
  const admin = await seedSuperAdmin();
  const categoriesAdded = await seedCategories();
  const serviceAreasAdded = await seedServiceAreas();

  const summary = {
    superAdminSeeded: Boolean(admin),
    categoriesAdded,
    serviceAreasAdded,
  };
  console.log("Seed completed:", summary);
  return summary;
}

if (require.main === module) {
  runSeeders()
    .catch((err) => {
      console.error("Seeder failed:", err.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await getPool().end().catch(() => {});
    });
}

module.exports = { runSeeders };
