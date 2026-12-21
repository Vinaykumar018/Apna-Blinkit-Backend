const express = require("express");
const controller = require("./vendorGrowth.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");

const catalogRouter = express.Router();
catalogRouter.get(
  "/variants",
  query({
    storeId: { type: "uuid" },
    search: { type: "string", max: 100 },
    unlistedOnly: { type: "boolean" },
    ...pagination,
  }),
  controller.listCatalogVariants
);

const productRequestsRouter = express.Router();
productRequestsRouter.get("/", query({ ...pagination }), controller.listMyProductRequests);
productRequestsRouter.post(
  "/",
  body({
    storeId: { type: "uuid", nullable: true },
    productName: { type: "string", required: true, min: 2, max: 160 },
    packSize: { type: "string", nullable: true, max: 80 },
    categoryName: { type: "string", nullable: true, max: 120 },
    notes: { type: "string", nullable: true, max: 500 },
  }),
  controller.createMyProductRequest
);

const storeCategoriesRouter = express.Router({ mergeParams: true });
storeCategoriesRouter.get("/", idParam("id"), controller.listMyStoreCategories);
storeCategoriesRouter.post(
  "/",
  idParam("id"),
  body({ name: { type: "string", required: true, min: 1, max: 32 } }),
  controller.addMyStoreCategory
);
storeCategoriesRouter.delete("/:categoryId", idParam("id", "categoryId"), controller.removeMyStoreCategory);

const storeAnalyticsRouter = express.Router({ mergeParams: true });
storeAnalyticsRouter.get(
  "/",
  idParam("id"),
  query({ period: { type: "enum", values: ["today", "week", "month", "all"], default: "month" } }),
  controller.getMyStoreAnalytics
);

module.exports = {
  catalogRouter,
  productRequestsRouter,
  storeCategoriesRouter,
  storeAnalyticsRouter,
};
