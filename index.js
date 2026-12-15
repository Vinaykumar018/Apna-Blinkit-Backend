const app = require("./src/app");
const env = require("./src/config/env");
const { connectDB } = require("./src/config/db");
const { assertSchemaUpToDate } = require("./src/database/migrate");
const { expireUnacceptedOrders } = require("./src/modules/order/order.service");
const { startPushWorker } = require("./src/modules/notification/push.worker");
const logger = require("./src/utils/logger");

function startOrderExpiry(server) {
  let scanning = false;
  async function scan() {
    if (scanning) return;
    scanning = true;
    try {
      await expireUnacceptedOrders();
    } catch (error) {
      logger.error("order.expiry_scan_failed", { errorCode: error.code });
    } finally {
      scanning = false;
    }
  }
  const timer = setInterval(scan, 60_000).unref();
  server.once("close", () => clearInterval(timer));
  void scan();
}

async function startServer() {
  env.assertValidEnv();
  await connectDB();
  await assertSchemaUpToDate();

  const server = app.listen(env.port, () => {
    console.log(`Apna Blinkit server running on http://localhost:${env.port} (${env.nodeEnv})`);
    startOrderExpiry(server);
    startPushWorker(server);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
