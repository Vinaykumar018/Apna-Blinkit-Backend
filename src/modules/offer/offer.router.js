const express = require("express");
const controller = require("./offer.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");

const OFFER_STATUSES = ["active", "upcoming", "expired", "paused"];
const DISCOUNT_TYPES = ["percentage", "fixed_amount"];
const APPLIES_TO = ["all_products", "selected_products"];

const listFilters = query({
  storeId: { type: "uuid" },
  status: { type: "enum", values: OFFER_STATUSES },
  appliesTo: { type: "enum", values: APPLIES_TO },
  ...pagination,
});

const offerFields = {
  discountType: { type: "enum", values: DISCOUNT_TYPES, required: true },
  discountValue: { type: "number", integer: true, min: 1, max: 10000000, required: true },
  appliesTo: { type: "enum", values: APPLIES_TO, default: "all_products" },
  listingIds: {
    type: "array",
    items: { type: "uuid" },
    maxItems: 200,
    unique: true,
    default: [],
  },
  minOrderPaise: { type: "number", integer: true, min: 0, max: 100000000, nullable: true },
  startsAt: { type: "string", required: true, max: 40 },
  endsAt: { type: "string", required: true, max: 40 },
  isActive: { type: "boolean", default: true },
};

// Admin: /api/v1/admin/offers
const adminRouter = express.Router();
adminRouter.get("/", listFilters, controller.list);

// Vendor app: /api/v1/vendor/offers and /api/v1/vendor/stores/:id/offers
const vendorRouter = express.Router();
vendorRouter.get("/", listFilters, controller.listMine);
vendorRouter.get("/:id", idParam("id"), controller.getMine);
vendorRouter.patch("/:id", idParam("id"), body(offerFields, { partial: true }), controller.updateMine);
vendorRouter.patch(
  "/:id/enabled",
  idParam("id"),
  body({ isActive: { type: "boolean", required: true } }),
  controller.setEnabledMine
);
vendorRouter.delete("/:id", idParam("id"), controller.removeMine);

const vendorStoreRouter = express.Router({ mergeParams: true });
vendorStoreRouter.post("/", idParam("id"), body(offerFields), controller.createMine);

module.exports = { adminRouter, vendorRouter, vendorStoreRouter };
