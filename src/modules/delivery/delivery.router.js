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
const EXCEPTION_REASONS = [
  "customer_unreachable", "incorrect_address", "customer_refused", "rider_vehicle_issue",
  "store_handover_delay", "product_damaged", "payment_discrepancy",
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
  body({ pickupCode: { type: "string", required: true, min: 6, max: 6, pattern: /^\d{6}$/ } }),
  controller.pickup
);
router.post(
  "/tasks/:id/deliver",
  requireRoles("delivery_partner"),
  idParam("id"),
  body({ otp: { type: "string", required: true, min: 4, max: 6 } }),
  controller.deliver
);
router.post(
  "/tasks/:id/exceptions",
  requireRoles("delivery_partner"),
  idParam("id"),
  body({
    clientReportId: { type: "uuid", required: true },
    reason: { type: "enum", values: EXCEPTION_REASONS, required: true },
    notes: { type: "string", nullable: true, max: 500 },
  }),
  controller.reportException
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
adminRouter.get(
  "/exceptions",
  query({
    status: { type: "enum", values: ["open", "resolved"], default: "open" },
    taskId: { type: "uuid" },
    ...pagination,
  }),
  controller.listExceptions
);
adminRouter.get(
  "/recovery",
  query({ ...pagination }),
  controller.listRecoverableAssignments
);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.post(
  "/:id/recover-assignment",
  idParam("id"),
  body({ reason: { type: "string", required: true, min: 3, max: 500 } }),
  controller.recoverAssignment
);
adminRouter.post(
  "/:id/exceptions/:exceptionId/resume",
  idParam("id"),
  idParam("exceptionId"),
  body({ note: { type: "string", required: true, min: 3, max: 500 } }),
  controller.resumeException
);
adminRouter.get(
  "/:id/exceptions/:exceptionId/return",
  idParam("id"),
  idParam("exceptionId"),
  controller.getReturn
);
const returnQuantity = { type: "number", integer: true, min: 0, max: 1000, required: true };
adminRouter.put(
  "/:id/exceptions/:exceptionId/return",
  idParam("id"),
  idParam("exceptionId"),
  body({
    note: { type: "string", required: true, min: 3, max: 500 },
    items: {
      type: "array", required: true, maxItems: 1000,
      items: { type: "object", fields: {
        orderItemId: { type: "uuid", required: true },
        sellableQuantity: returnQuantity,
        damagedQuantity: returnQuantity,
        missingQuantity: returnQuantity,
      } },
    },
  }),
  controller.confirmReturn
);
adminRouter.put(
  "/:id/exceptions/:exceptionId/cod-collected",
  idParam("id"),
  idParam("exceptionId"),
  body({
    amountPaise: { type: "number", integer: true, min: 0, max: 2147483647, required: true },
    note: { type: "string", required: true, min: 3, max: 500 },
  }),
  controller.recordCod
);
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
