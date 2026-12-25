/** Request schemas for the auth endpoints (see src/utils/schema.js). */
const { body } = require("../../utils/schema");
const ApiError = require("../../utils/ApiError");
const { PUBLIC_APPS } = require("./auth.modal");
const { VEHICLE_TYPES, onboardingExtraFields } = require("../rider/rider.router");

const EMAIL = {
  type: "string",
  nullable: true,
  max: 180,
  lowercase: true,
  pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  patternMessage: "email is not valid",
};
const GSTIN = {
  type: "string",
  nullable: true,
  uppercase: true,
  pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  patternMessage: "gstin must be a valid 15-character GSTIN",
};
const CODE = { type: "string", required: true, pattern: /^\d{6}$/, patternMessage: "code must be 6 digits" };

const account = {
  name: { type: "string", required: true, max: 120 },
  phone: { type: "phone", required: true },
  email: EMAIL,
  password: { type: "password", required: true },
};

const validateRegisterCustomer = body(account);

const validateRegisterVendor = body({
  name: account.name,
  phone: account.phone,
  email: account.email,
  password: { type: "password" },
  onboardingToken: { type: "string", max: 1000 },
  businessName: { type: "string", required: true, max: 160 },
  gstin: GSTIN,
  categoryName: { type: "string", nullable: true, max: 120 },
  addressLine: { type: "string", nullable: true, max: 500 },
  locationCoords: { type: "string", nullable: true, max: 80 },
  storePhotoKeys: { type: "array", items: { type: "string", max: 500 }, maxItems: 5 },
  aadhaarDocKey: { type: "string", nullable: true, max: 500 },
  businessProofDocKey: { type: "string", nullable: true, max: 500 },
  bankAccountNumber: {
    type: "string",
    nullable: true,
    pattern: /^\d{9,18}$/,
    patternMessage: "bankAccountNumber must be 9 to 18 digits",
  },
  ifscCode: {
    type: "string",
    nullable: true,
    uppercase: true,
    pattern: /^[A-Z]{4}0[A-Z0-9]{6}$/,
    patternMessage: "ifscCode must be a valid 11-character IFSC code",
  },
});

const validateRegisterRider = body({
  name: account.name,
  phone: account.phone,
  email: account.email,
  password: { type: "password" },
  onboardingToken: { type: "string", max: 1000 },
  serviceAreaId: { type: "uuid", nullable: true },
  vehicleType: { type: "enum", values: VEHICLE_TYPES, required: true },
  vehicleNumber: { type: "string", nullable: true, max: 20, uppercase: true },
  ...onboardingExtraFields,
});

const credentials = {
  phone: { type: "phone" },
  email: { type: "string", max: 180, lowercase: true },
  // Not checked for length (older accounts may have shorter ones) or trimmed.
  password: { type: "string", required: true, max: 200, trim: false },
};

/** Exactly one of phone or email. */
function oneIdentifier(req, res, next) {
  const { phone, email } = req.body;
  if (Boolean(phone) === Boolean(email)) {
    const message = "Send either phone or email";
    return next(new ApiError(400, message, [{ field: "phone", message }], "VALIDATION_ERROR"));
  }
  return next();
}

const validateLogin = [body({ ...credentials, app: { type: "enum", values: PUBLIC_APPS, required: true } }), oneIdentifier];

const validateAdminLogin = [body(credentials), oneIdentifier];

const validateRefresh = body({ refreshToken: { type: "string", required: true, max: 200 } });

const validateUpdateMe = body({ name: { type: "string", max: 120 }, email: EMAIL }, { partial: true });

const validateUpdatePreferences = body(
  {
    preferredLanguage: { type: "enum", values: ["English", "हिन्दी"] },
    notificationsEnabled: { type: "boolean" },
  },
  { partial: true }
);

const validateChangePassword = body({
  currentPassword: { type: "string", required: true, max: 200, trim: false },
  newPassword: { type: "password", required: true },
});

const validateRequestOtp = body({
  phone: { type: "phone", required: true },
  purpose: { type: "enum", values: ["login", "password_reset"], required: true },
  app: { type: "enum", values: PUBLIC_APPS },
});

const validateOtpLogin = body({
  phone: { type: "phone", required: true },
  code: CODE,
  app: { type: "enum", values: PUBLIC_APPS, required: true },
});

const validateResetPassword = body({
  phone: { type: "phone", required: true },
  code: CODE,
  newPassword: { type: "password", required: true },
});

const validateVerifyPhone = body({ code: CODE });

module.exports = {
  validateRegisterCustomer,
  validateRegisterVendor,
  validateRegisterRider,
  validateLogin,
  validateAdminLogin,
  validateRefresh,
  validateUpdateMe,
  validateUpdatePreferences,
  validateChangePassword,
  validateRequestOtp,
  validateOtpLogin,
  validateResetPassword,
  validateVerifyPhone,
};
