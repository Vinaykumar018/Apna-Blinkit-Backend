/**
 * Placeholder seeder runner for initial Super Admin, categories, and serviceable areas.
 */
async function runSeeders() {
  console.log("Seeders initialized (no seeders configured yet).");
}

if (require.main === module) {
  runSeeders().catch((err) => {
    console.error("Seeder failed:", err);
    process.exit(1);
  });
}

module.exports = { runSeeders };
