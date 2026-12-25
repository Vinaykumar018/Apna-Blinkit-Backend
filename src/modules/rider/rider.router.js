const express = require("express");
const controller = require("./rider.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { APPROVAL_STATUSES } = require("../../utils/approval");
const {
  IFSC,
  BANK_ACCOUNT,
  requireOnboarding,
  onboardingFileBody,
} = require("../../middlewares/onboarding.middleware");

const VEHICLE_TYPES = ["bicycle", "motorcycle", "scooter", "e_rickshaw", "on_foot", "other"];

const profileFields = {
  serviceAreaId: { type: "uuid", required: true },
  vehicleType: { type: "enum", values: VEHICLE_TYPES, required: true },
  vehicleNumber: { type: "string", nullable: true, max: 20, uppercase: true },
};

const onboardingExtraFields = {
  addressLine: { type: "string", nullable: true, max: 500 },
  city: { type: "string", nullable: true, max: 100 },
  pincode: { type: "string", nullable: true, pattern: /^\d{6}$/, patternMessage: "pincode must be 6 digits" },
  profilePhotoKey: { type: "string", nullable: true, max: 500 },
  identityDocKey: { type: "string", nullable: true, max: 500 },
  licenceDocKey: { type: "string", nullable: true, max: 500 },
  rcDocKey: { type: "string", nullable: true, max: 500 },
  bankAccountHolder: { type: "string", nullable: true, max: 120 },
  bankAccountNumber: { type: "string", nullable: true, ...BANK_ACCOUNT },
  ifscCode: { type: "string", nullable: true, uppercase: true, ...IFSC },
  bankName: { type: "string", nullable: true, max: 120 },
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

// Onboarding: mounted at /api/v1/auth/rider/onboarding behind signed onboarding JWT.
const onboardingRouter = express.Router();
onboardingRouter.get(
  "/status",
  requireOnboarding(["rider_status", "rider_resubmit"]),
  controller.getOnboardingStatus
);
onboardingRouter.post(
  "/session",
  requireOnboarding(["rider_status"]),
  controller.claimApprovedSession
);
onboardingRouter.post(
  "/uploads",
  requireOnboarding(["rider_register", "rider_resubmit"]),
  query({ kind: { type: "enum", values: ["profile_photo", "identity", "licence", "rc"] } }),
  onboardingFileBody,
  controller.uploadOnboardingFile
);
onboardingRouter.put(
  "/",
  requireOnboarding(["rider_resubmit"]),
  body({
    name: { type: "string", required: true, max: 120 },
    serviceAreaId: { type: "uuid", nullable: true },
    vehicleType: { type: "enum", values: VEHICLE_TYPES, required: true },
    vehicleNumber: { type: "string", nullable: true, max: 20, uppercase: true },
    ...onboardingExtraFields,
  }),
  controller.resubmitOnboarding
);

module.exports = { adminRouter, onboardingRouter, profileFields, onboardingExtraFields, VEHICLE_TYPES };
