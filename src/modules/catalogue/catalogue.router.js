const express = require("express");
const controller = require("./catalogue.controller");
const { query, idParam, pagination } = require("../../utils/schema");

// Public, for the customer app (browsing needs no sign-in).

// /api/v1/stores
const storeRouter = express.Router();
storeRouter.get("/", query({ zoneId: { type: "uuid" }, serviceAreaId: { type: "uuid" } }), controller.listStores);
storeRouter.get("/:id", idParam("id"), controller.getStore);
storeRouter.get(
  "/:id/products",
  idParam("id"),
  query({ categoryId: { type: "uuid" }, search: { type: "string", max: 100 }, ...pagination }),
  controller.storeProducts
);

// /api/v1/search
const searchRouter = express.Router();
searchRouter.get(
  "/",
  query({
    q: { type: "string", required: true, min: 2, max: 100 },
    zoneId: { type: "uuid", required: true },
    ...pagination,
  }),
  controller.search
);

module.exports = { storeRouter, searchRouter };
