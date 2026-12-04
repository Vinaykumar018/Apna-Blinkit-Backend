const express = require("express");
const controller = require("./inventory.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");

const MOVEMENT_TYPES = [
  "opening_balance", "purchase_receipt", "sale_deduction", "reservation", "reservation_release",
  "return_restock", "damage", "expiry_wastage", "transfer_in", "transfer_out", "manual_adjustment", "stock_count",
];

const movementFields = body({
  type: { type: "enum", values: Object.keys(controller.MANUAL_TYPES), required: true },
  // Whole packs. For stock_count it is the counted total; for manual_adjustment it may be negative.
  quantity: { type: "number", integer: true, min: -1000000, max: 1000000, required: true },
  // Every stock change needs a reason (docs §4).
  reason: { type: "string", required: true, min: 3, max: 500 },
  // For example a supplier bill number.
  reference: { type: "string", nullable: true, max: 100 },
});

const historyFilters = query({ type: { type: "enum", values: MOVEMENT_TYPES }, ...pagination });

// Admin: /api/v1/admin/listings/:id/stock-movements (Super Admin).
const adminListingRouter = express.Router({ mergeParams: true });
adminListingRouter.get("/", idParam("id"), historyFilters, controller.listForListing);
adminListingRouter.post("/", idParam("id"), movementFields, controller.create);

// Admin: /api/v1/admin/stock-movements, across listings.
const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({
    storeId: { type: "uuid" },
    type: { type: "enum", values: MOVEMENT_TYPES },
    // Product, pack, SKU, store, reason or reference.
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.list
);

// Vendor app: /api/v1/vendor/listings/:id/stock-movements (own stores only).
const vendorListingRouter = express.Router({ mergeParams: true });
vendorListingRouter.get("/", idParam("id"), historyFilters, controller.listMineForListing);
vendorListingRouter.post("/", idParam("id"), movementFields, controller.createMine);

module.exports = { adminListingRouter, adminRouter, vendorListingRouter };
