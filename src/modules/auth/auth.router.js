const express = require("express");
const controller = require("./auth.controller");
const v = require("./auth.validation");
const { authenticate } = require("../../middlewares/auth.middleware");
const { authLimiter, registerLimiter, otpLimiter, refreshLimiter } = require("../../middlewares/rateLimit.middleware");
const { idParam } = require("../../utils/schema");

// Mounted at /api/v1/auth
const router = express.Router();

router.get("/health", controller.health);

// Registration. Vendors and riders wait for Super Admin approval.
router.post("/register/customer", registerLimiter, v.validateRegisterCustomer, controller.registerCustomer);
router.post("/register/vendor", registerLimiter, v.validateRegisterVendor, controller.registerVendor);
router.post("/register/rider", registerLimiter, v.validateRegisterRider, controller.registerRider);

// Sign in and sessions.
router.post("/login", authLimiter, v.validateLogin, controller.login);
router.post("/refresh", refreshLimiter, v.validateRefresh, controller.refresh);
router.post("/logout", authenticate, controller.logout);
router.post("/logout-all", authenticate, controller.logoutAll);
router.get("/sessions", authenticate, controller.listSessions);
router.delete("/sessions/:id", authenticate, idParam("id"), controller.revokeOneSession);

// Codes by SMS (answer 503 while OTP_PROVIDER is "disabled").
router.post("/otp/request", otpLimiter, v.validateRequestOtp, controller.requestOtp);
router.post("/otp/login", authLimiter, v.validateOtpLogin, controller.loginWithOtp);
router.post("/password/reset", authLimiter, v.validateResetPassword, controller.resetPassword);

// The signed-in user.
router.get("/me", authenticate, controller.me);
router.patch("/me", authenticate, v.validateUpdateMe, controller.updateMe);
router.patch("/me/preferences", authenticate, v.validateUpdatePreferences, controller.updateMyPreferences);
router.post("/password/change", authenticate, authLimiter, v.validateChangePassword, controller.changePassword);
router.post("/phone/verify/request", authenticate, otpLimiter, controller.requestPhoneVerification);
router.post("/phone/verify", authenticate, authLimiter, v.validateVerifyPhone, controller.verifyPhone);

module.exports = router;
