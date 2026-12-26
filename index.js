const app = require("./src/app");
const env = require("./src/config/env");
const { connectDB } = require("./src/config/db");
const { assertSchemaUpToDate } = require("./src/database/migrate");
const { expireUnacceptedOrders } = require("./src/modules/order/order.service");
const { autoDispatch } = require("./src/modules/delivery/delivery.service");
const { startPushWorker } = require("./src/modules/notification/push.worker");
const logger = require("./src/utils/logger");

/** Runs a job now and then every intervalMs, never overlapping itself, until the server closes. */
function startRepeatingJob(server, failureEvent, job, intervalMs) {
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      await job();
    } catch (error) {
      logger.error(failureEvent, { errorCode: error.code });
    } finally {
      running = false;
    }
  }
  const timer = setInterval(run, intervalMs).unref();
  server.once("close", () => clearInterval(timer));
  void run();
}

async function startServer() {
  env.assertValidEnv();
  await connectDB();
  await assertSchemaUpToDate();

  const server = app.listen(env.port, () => {
    console.log(`Apna Blinkit server running on http://localhost:${env.port} (${env.nodeEnv})`);
    startRepeatingJob(server, "order.expiry_scan_failed", expireUnacceptedOrders, 60_000);
    if (env.delivery.autoDispatch) {
      startRepeatingJob(server, "delivery.auto_dispatch_failed", autoDispatch, env.delivery.autoDispatchIntervalSeconds * 1000);
      console.log(`Automatic rider assignment is on (every ${env.delivery.autoDispatchIntervalSeconds}s).`);
    }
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
