const express = require("express");
const controller = require("./delivery.controller");
const riderController = require("../rider/rider.controller");
const { validateAvailability } = require("./delivery.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");
const { body, query, idParam, pagination } = require("../../utils/schema");

const TASK_STATUSES = [
  "unassigned",
  "assigned",
  "accepted",
  "picking_up",
  "out_for_delivery",
  "delivered",
  "failed",
  "cancelled",
];

const router = express.Router();
router.get("/health", controller.health);
router.get(
  "/assigned",
  requireRoles("delivery_partner"),
  query({ status: { type: "enum", values: TASK_STATUSES }, ...pagination }),
  controller.listAssigned
);
router.patch(
  "/availability",
  requireRoles("delivery_partner"),
  validateAvailability,
  riderController.setOnline
);
router.post(
  "/tasks/:id/accept",
  requireRoles("delivery_partner"),
  idParam("id"),
  controller.accept
);
router.post(
  "/tasks/:id/reject",
  requireRoles("delivery_partner"),
  idParam("id"),
  body({ reason: { type: "string", required: true, min: 3, max: 500 } }),
  controller.reject
);
router.post(
  "/tasks/:id/stops/:stopId/pickup",
  requireRoles("delivery_partner"),
  idParam("id"),
  idParam("stopId"),
  controller.pickup
);
router.post(
  "/tasks/:id/deliver",
  requireRoles("delivery_partner"),
  idParam("id"),
  body({ otp: { type: "string", required: true, min: 4, max: 6 } }),
  controller.deliver
);

const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({
    status: { type: "enum", values: TASK_STATUSES },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.list
);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.post(
  "/:id/assign",
  idParam("id"),
  body({
    riderId: { type: "uuid", required: true },
    reason: { type: "string", nullable: true, max: 500 },
  }),
  controller.assign
);

module.exports = router;
module.exports.adminRouter = adminRouter;
