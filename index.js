const app = require("./src/app");
const env = require("./src/config/env");
const { connectDB } = require("./src/config/db");
const { assertSchemaUpToDate } = require("./src/database/migrate");

async function startServer() {
  env.assertValidEnv();
  await connectDB();
  await assertSchemaUpToDate();

  app.listen(env.port, () => {
    console.log(`Apna Blinkit server running on http://localhost:${env.port} (${env.nodeEnv})`);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
