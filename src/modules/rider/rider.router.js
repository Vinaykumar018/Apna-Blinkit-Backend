const express = require("express");
const controller = require("./rider.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { APPROVAL_STATUSES } = require("../../utils/approval");

const VEHICLE_TYPES = ["bicycle", "motorcycle", "scooter", "e_rickshaw", "on_foot", "other"];

const profileFields = {
  serviceAreaId: { type: "uuid", required: true },
  vehicleType: { type: "enum", values: VEHICLE_TYPES, required: true },
  vehicleNumber: { type: "string", nullable: true, max: 20, uppercase: true },
};

// Admin: mounted at /api/v1/admin/delivery-partners behind the Super Admin check.
const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({
    status: { type: "enum", values: APPROVAL_STATUSES },
    serviceAreaId: { type: "uuid" },
    isOnline: { type: "boolean" },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.list
);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.patch("/:id", idParam("id"), body(profileFields, { partial: true }), controller.update);
adminRouter.post(
  "/:id/status",
  idParam("id"),
  body({
    status: { type: "enum", values: APPROVAL_STATUSES, required: true },
    reason: { type: "string", nullable: true, max: 500 },
  }),
  controller.changeStatus
);

module.exports = { adminRouter, profileFields, VEHICLE_TYPES };
