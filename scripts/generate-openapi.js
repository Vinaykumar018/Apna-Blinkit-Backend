// Writes docs/openapi.json from the running app's routes and validators.
// Run after changing any route, validator or docs/API.md: npm run openapi
const fs = require("node:fs");
const path = require("node:path");

// The app is only inspected, never started, so no database is needed.
process.env.JWT_SECRET ||= "openapi-generator-does-not-sign-tokens";
const app = require("../src/app");
const { buildOpenApi } = require("../src/docs/openapi");

const { spec, undocumented } = buildOpenApi(app);
const out = path.join(__dirname, "../docs/openapi.json");
fs.writeFileSync(out, `${JSON.stringify(spec, null, 2)}\n`);

const operations = Object.values(spec.paths).reduce((n, item) => n + Object.keys(item).length, 0);
console.log(`Wrote docs/openapi.json: ${operations} operations.`);
if (undocumented.length) {
  console.log(`Not described in docs/API.md yet (${undocumented.length}):\n  ${undocumented.join("\n  ")}`);
}
