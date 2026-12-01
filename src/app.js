const express = require("express");
const cors = require("cors");
const env = require("./config/env");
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

module.exports = app;
