const express = require("express");
const controller = require("./vendor.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const ApiError = require("../../utils/ApiError");
const { detectImage } = require("../../utils/image");
const { verifyOnboardingToken } = require("../../utils/jwt");
const { VENDOR_STATUSES } = require("./vendor.modal");

const GSTIN = {
  pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  patternMessage: "gstin must be a valid 15-character GSTIN",
};

const IFSC = {
  pattern: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  patternMessage: "ifscCode must be a valid 11-character IFSC code",
};

const BANK_ACCOUNT = {
  pattern: /^\d{9,18}$/,
  patternMessage: "bankAccountNumber must be 9 to 18 digits",
};

function requireOnboarding(allowedKinds) {
  const middleware = (req, res, next) => {
    const authHeader = req.get("authorization") || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const token = bearer || req.get("x-onboarding-token") || "";
    if (!token) {
      return next(new ApiError(401, "Missing onboarding verification token", [], "UNAUTHORIZED"));
    }
    try {
      const decoded = verifyOnboardingToken(token);
      if (!allowedKinds.includes(decoded.kind)) {
        return next(new ApiError(403, "Invalid onboarding token scope", [], "FORBIDDEN"));
      }
      req.onboarding = decoded;
      return next();
    } catch {
      return next(new ApiError(401, "Onboarding session expired. Verify OTP again.", [], "INVALID_ONBOARDING_TOKEN"));
    }
  };
  middleware.openapi = { auth: true };
  return middleware;
}

const rawOnboardingBody = express.raw({
  type: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  limit: 5 * 1024 * 1024,
});

function onboardingFileBody(req, res, next) {
  rawOnboardingBody(req, res, (err) => {
    if (err && err.type === "entity.too.large") {
      return next(new ApiError(413, "File is too large. The limit is 5 MB."));
    }
    if (err) return next(err);
    if (!Buffer.isBuffer(req.body)) {
      return next(new ApiError(415, "Send a JPEG, PNG, WebP or PDF file.", [], "UNSUPPORTED_MEDIA_TYPE"));
    }
    const img = detectImage(req.body);
    const isPdf = req.body.length >= 5 && req.body.subarray(0, 5).toString("latin1") === "%PDF-";
    if (!img && !isPdf) {
      return next(new ApiError(415, "File must be a JPEG, PNG, WebP image or PDF document.", [], "UNSUPPORTED_MEDIA_TYPE"));
    }
    req.onboardingFile = {
      body: req.body,
      contentType: img ? img.contentType : "application/pdf",
      extension: img ? img.extension : "pdf",
    };
    return next();
  });
}
onboardingFileBody.openapi = { binaryBody: { types: ["image/jpeg", "image/png", "image/webp", "application/pdf"] } };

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
