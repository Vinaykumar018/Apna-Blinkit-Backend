const express = require("express");
const ApiError = require("../utils/ApiError");
const { detectImage } = require("../utils/image");
const { verifyOnboardingToken } = require("../utils/jwt");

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

module.exports = {
  GSTIN,
  IFSC,
  BANK_ACCOUNT,
  requireOnboarding,
  onboardingFileBody,
};
