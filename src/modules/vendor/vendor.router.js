const express = require("express");
const controller = require("./vendor.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const {
  GSTIN,
  IFSC,
  BANK_ACCOUNT,
  requireOnboarding,
  onboardingFileBody,
} = require("../../middlewares/onboarding.middleware");
const { VENDOR_STATUSES } = require("./vendor.modal");

const vendorFields = {
  businessName: { type: "string", required: true, max: 160 },
  ownerName: { type: "string", required: true, max: 120 },
  phone: { type: "phone", required: true },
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

// Onboarding: mounted at /api/v1/auth/vendor/onboarding behind signed onboarding JWT.
const onboardingRouter = express.Router();
onboardingRouter.get(
  "/status",
  requireOnboarding(["vendor_status", "vendor_resubmit"]),
  controller.getOnboardingStatus
);
onboardingRouter.post(
  "/session",
  requireOnboarding(["vendor_status"]),
  controller.claimApprovedSession
);
onboardingRouter.post(
  "/uploads",
  requireOnboarding(["vendor_register", "vendor_resubmit"]),
  query({ kind: { type: "enum", values: ["store_photo", "aadhaar", "business_proof"] } }),
  onboardingFileBody,
  controller.uploadOnboardingFile
);
onboardingRouter.put(
  "/",
  requireOnboarding(["vendor_resubmit"]),
  body({
    name: { type: "string", required: true, max: 120 },
    businessName: { type: "string", required: true, max: 160 },
    categoryName: { type: "string", nullable: true, max: 120 },
    addressLine: { type: "string", nullable: true, max: 500 },
    locationCoords: { type: "string", nullable: true, max: 80 },
    storePhotoKeys: { type: "array", items: { type: "string", max: 500 }, maxItems: 5 },
    aadhaarDocKey: { type: "string", nullable: true, max: 500 },
    businessProofDocKey: { type: "string", nullable: true, max: 500 },
    bankAccountNumber: { type: "string", nullable: true, ...BANK_ACCOUNT },
    ifscCode: { type: "string", nullable: true, uppercase: true, ...IFSC },
    gstin: { type: "string", nullable: true, uppercase: true, ...GSTIN },
  }),
  controller.resubmitOnboarding
);

module.exports = { adminRouter, onboardingRouter };
