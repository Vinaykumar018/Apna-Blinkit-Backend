const express = require("express");
const adminController = require("./admin.controller");
const {
  validateAdminLogin,
  validateDashboardQuery,
} = require("./admin.validation");
const { authenticate, authorizeRoles } = require("../../middlewares/auth.middleware");
const { authLimiter } = require("../../middlewares/rateLimit.middleware");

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

module.exports = router;
