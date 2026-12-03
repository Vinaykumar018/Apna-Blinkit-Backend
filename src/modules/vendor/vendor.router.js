const express = require("express");
const controller = require("./vendor.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { VENDOR_STATUSES } = require("./vendor.modal");

const PHONE = { pattern: /^\+?\d{10,15}$/, patternMessage: "phone must be 10 to 15 digits" };
const GSTIN = {
  pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  patternMessage: "gstin must be a valid 15-character GSTIN",
};

const vendorFields = {
  businessName: { type: "string", required: true, max: 160 },
  ownerName: { type: "string", required: true, max: 120 },
  phone: { type: "string", required: true, ...PHONE },
  email: { type: "string", nullable: true, max: 180, lowercase: true, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, patternMessage: "email is not valid" },
  gstin: { type: "string", nullable: true, uppercase: true, ...GSTIN },
  // The sign-in account of the vendor (registered with role "vendor").
  userId: { type: "uuid", nullable: true },
};

// Admin: mounted at /api/v1/admin/vendors behind the Super Admin check.
const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({ status: { type: "enum", values: VENDOR_STATUSES }, search: { type: "string", max: 100 }, ...pagination }),
  controller.list
);
adminRouter.post("/", body(vendorFields), controller.create);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.patch("/:id", idParam("id"), body(vendorFields, { partial: true }), controller.update);
adminRouter.post(
  "/:id/status",
  idParam("id"),
  body({
    status: { type: "enum", values: VENDOR_STATUSES, required: true },
    reason: { type: "string", nullable: true, max: 500 },
  }),
  controller.changeStatus
);

module.exports = { adminRouter };
