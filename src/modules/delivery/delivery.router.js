const express = require("express");
const controller = require("./delivery.controller");
const riderController = require("../rider/rider.controller");
const riderOps = require("../rider/riderOps.controller");
const { VEHICLE_TYPES } = require("../rider/rider.router");
const { validateAvailability } = require("./delivery.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");
const { IFSC, BANK_ACCOUNT, onboardingFileBody } = require("../../middlewares/onboarding.middleware");
const { body, query, idParam, pagination } = require("../../utils/schema");

const RIDER_TICKET_CATEGORIES = ["Payment", "Order delivery", "Account", "Documents", "Other"];
const riderOnly = requireRoles("delivery_partner");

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
  query({
    status: { type: "enum", values: TASK_STATUSES },
    statusGroup: { type: "enum", values: ["active", "completed", "cancelled"] },
    period: { type: "enum", values: ["all", "today", "week", "month"] },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.listAssigned
);
router.get(
  "/performance",
  requireRoles("delivery_partner"),
  query({
    period: { type: "enum", values: ["today", "week", "month"], default: "month" },
  }),
  controller.getPerformance
);
router.get(
  "/tasks/:id",
  requireRoles("delivery_partner"),
  idParam("id"),
  controller.getMyTaskById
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

router.patch(
  "/profile",
  riderOnly,
  body(
    {
      name: { type: "string", min: 1, max: 120 },
      email: {
        type: "string",
        nullable: true,
        max: 180,
        lowercase: true,
        pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        patternMessage: "email is not valid",
      },
      addressLine: { type: "string", nullable: true, max: 500 },
      city: { type: "string", nullable: true, max: 100 },
      pincode: { type: "string", nullable: true, pattern: /^\d{6}$/, patternMessage: "pincode must be 6 digits" },
      profilePhotoKey: { type: "string", nullable: true, max: 500 },
    },
    { partial: true }
  ),
  riderOps.updateMyProfile
);
router.get("/vehicle", riderOnly, riderOps.getMyVehicle);
router.patch(
  "/vehicle",
  riderOnly,
  body(
    {
      vehicleType: { type: "enum", values: VEHICLE_TYPES },
      vehicleNumber: { type: "string", nullable: true, max: 20, uppercase: true },
      vehicleModel: { type: "string", nullable: true, max: 80 },
      vehicleColor: { type: "string", nullable: true, max: 40 },
    },
    { partial: true }
  ),
  riderOps.updateMyVehicle
);
router.get("/documents", riderOnly, riderOps.getMyDocuments);
router.post(
  "/documents",
  riderOnly,
  query({ kind: { type: "enum", values: ["profile_photo", "identity", "licence", "rc"], default: "identity" } }),
  onboardingFileBody,
  riderOps.uploadMyDocument
);

router.get(
  "/earnings",
  riderOnly,
  query({ period: { type: "enum", values: ["today", "week", "month"], default: "today" } }),
  riderOps.getMyEarnings
);
router.get(
  "/transactions",
  riderOnly,
  query({ type: { type: "enum", values: ["all", "earnings", "payouts", "cod"], default: "all" }, ...pagination }),
  riderOps.listMyTransactions
);
router.get("/cod", riderOnly, query(pagination), riderOps.getMyCodSummary);
router.post(
  "/cod/deposit",
  riderOnly,
  body({
    amountPaise: { type: "number", integer: true, min: 1, max: 100000000, nullable: true },
    note: { type: "string", nullable: true, max: 500 },
  }),
  riderOps.depositMyCod
);
router.get("/bank-account", riderOnly, riderOps.getMyBankAccount);
router.put(
  "/bank-account",
  riderOnly,
  body({
    holderName: { type: "string", required: true, min: 1, max: 120 },
    bankName: { type: "string", required: true, min: 1, max: 120 },
    accountNumber: { type: "string", nullable: true, ...BANK_ACCOUNT },
    ifscCode: { type: "string", required: true, uppercase: true, ...IFSC },
  }),
  riderOps.updateMyBankAccount
);
router.get("/settlements", riderOnly, query(pagination), riderOps.listMySettlements);
router.post(
  "/settlements",
  riderOnly,
  body({ amountPaise: { type: "number", integer: true, min: 1, max: 100000000, nullable: true } }),
  riderOps.requestMySettlement
);

router.get("/support/tickets", riderOnly, query(pagination), riderOps.listMySupportTickets);
router.post(
  "/support/tickets",
  riderOnly,
  body({
    category: { type: "enum", values: RIDER_TICKET_CATEGORIES, required: true },
    reference: { type: "string", nullable: true, max: 160 },
    message: { type: "string", required: true, min: 3, max: 2000 },
  }),
  riderOps.createMySupportTicket
);
router.get("/support/tickets/:id", riderOnly, idParam("id"), riderOps.getMySupportTicket);
router.post(
  "/support/tickets/:id/replies",
  riderOnly,
  idParam("id"),
  body({ message: { type: "string", required: true, min: 1, max: 2000 } }),
  riderOps.replyToMySupportTicket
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
