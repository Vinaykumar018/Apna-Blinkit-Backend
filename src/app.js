const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const modulesRouter = require("./modules");
const { notFoundHandler, errorHandler } = require("./middlewares/error.middleware");
const { sendSuccess } = require("./utils/apiResponse");
const { query } = require("./config/db");
const requestContext = require("./middlewares/request.middleware");

const app = express();

app.use(requestContext);
app.use(cors({ origin: env.corsOrigin }));
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));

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

app.get("/health/db", async (req, res) => {
  const result = await query("SELECT NOW() AS db_time");
  return sendSuccess(res, {
    message: "Database connected",
    data: { dbTime: result.rows[0].db_time },
  });
});

app.use("/api/v1", modulesRouter);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
