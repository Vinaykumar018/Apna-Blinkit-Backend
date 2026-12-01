const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { connectDB } = require("./config/db");
const modulesRouter = require("./modules");
const { notFoundHandler, errorHandler } = require("./middlewares/error.middleware");
const { sendSuccess } = require("./utils/apiResponse");

const app = express();

app.use(cors({ origin: env.corsOrigin }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  return sendSuccess(res, {
    message: "Apna Blinkit API is running",
    data: { env: env.nodeEnv },
  });
});

app.get("/health", (req, res) => {
  return sendSuccess(res, {
    message: "OK",
    data: { uptime: process.uptime() },
  });
});

app.use("/api/v1", modulesRouter);

app.use(notFoundHandler);
app.use(errorHandler);

async function startServer() {
  await connectDB();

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
