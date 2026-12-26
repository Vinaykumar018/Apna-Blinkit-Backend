const express = require("express");
const adminController = require("./admin.controller");
const {
  validateAdminLogin,
  validateDashboardQuery,
} = require("./admin.validation");
const { authenticate, authorizeRoles } = require("../../middlewares/auth.middleware");
const { authLimiter } = require("../../middlewares/rateLimit.middleware");
const { query } = require("../../utils/schema");

const router = express.Router();

router.get("/health", adminController.health);
router.post("/login", authLimiter, validateAdminLogin, adminController.login);
router.get("/me", authenticate, authorizeRoles("super_admin"), adminController.me);
router.get(
  "/notifications/summary",
  authenticate,
  authorizeRoles("super_admin"),
  adminController.getNotificationSummary
);
router.get(
  "/dashboard",
  authenticate,
  authorizeRoles("super_admin"),
  validateDashboardQuery,
  adminController.getDashboard
);
router.get(
  "/reports",
  authenticate,
  authorizeRoles("super_admin"),
  query({ days: { type: "number", integer: true, min: 1, max: 90 } }),
  adminController.getReport
);

module.exports = router;
