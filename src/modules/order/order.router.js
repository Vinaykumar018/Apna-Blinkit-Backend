const express = require("express");
const controller = require("./order.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");

const ORDER_STATUSES = [
  "pending_confirmation", "confirmed", "preparing", "ready_for_pickup",
  "out_for_delivery", "delivered", "cancelled", "delivery_failed",
];

// Customer app: /api/v1/customer/checkout
const checkoutRouter = express.Router();
checkoutRouter.post("/quote", body({ addressId: { type: "uuid", required: true } }), controller.quote);
checkoutRouter.post(
  "/",
  body({
    addressId: { type: "uuid", required: true },
    paymentMethod: { type: "enum", values: ["cod"], required: true },
    // The total the customer saw in the quote; a different total now means prices changed.
    expectedTotalPaise: { type: "number", integer: true, min: 0, max: 100000000, required: true },
    // Made once per "Place order" tap by the app; a retry sends the same value.
    idempotencyKey: { type: "string", required: true, min: 8, max: 100 },
  }),
  controller.place
);

// Customer app: /api/v1/customer/orders (checkouts, each with its store orders).
const customerRouter = express.Router();
customerRouter.get("/", query({ ...pagination }), controller.listMine);
customerRouter.get("/:id", idParam("id"), controller.getMine);
customerRouter.post(
  "/:id/cancel",
  idParam("id"),
  body({ reason: { type: "string", required: true, min: 3, max: 500 } }),
  controller.cancelMine
);

// Admin: /api/v1/admin/orders (store orders).
const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({
    status: { type: "enum", values: ORDER_STATUSES },
    paymentStatus: { type: "enum", values: ["pending", "authorized", "paid", "partially_refunded", "refunded", "failed"] },
    sourceType: { type: "enum", values: ["hub", "partner_store"] },
    storeId: { type: "uuid" },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.list
);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.post(
  "/:id/cancel",
  idParam("id"),
  body({ reason: { type: "string", required: true, min: 3, max: 500 } }),
  controller.cancel
);

const vendorRouter = express.Router();
vendorRouter.get(
  "/",
  query({
    status: { type: "enum", values: ORDER_STATUSES },
    paymentStatus: { type: "enum", values: ["pending", "authorized", "paid", "partially_refunded", "refunded", "failed"] },
    sourceType: { type: "enum", values: ["hub", "partner_store"] },
    storeId: { type: "uuid" },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.listVendor
);
vendorRouter.get("/:id", idParam("id"), controller.getVendorOrder);
vendorRouter.get("/:id/tracking", idParam("id"), controller.getVendorOrderTracking);
vendorRouter.put(
  "/:id/items/:itemId/packing",
  idParam("id"),
  idParam("itemId"),
  body({
    pickedQuantity: { type: "number", integer: true, required: true, min: 0, max: 1000 },
    packedQuantity: { type: "number", integer: true, required: true, min: 0, max: 1000 },
  }),
  controller.savePacking
);
vendorRouter.get("/:id/pickup-code", idParam("id"), controller.getPickupCode);
vendorRouter.post(
  "/:id/reject",
  idParam("id"),
  body({ reason: { type: "string", required: true, min: 3, max: 500 } }),
  controller.rejectVendor
);
for (const transition of ["accept", "prepare", "ready"]) {
  vendorRouter.post(`/:id/${transition}`, idParam("id"), (req, res) => {
    req.params.transition = transition;
    return controller.transitionVendor(req, res);
  });
}

module.exports = { checkoutRouter, customerRouter, adminRouter, vendorRouter, ORDER_STATUSES };
