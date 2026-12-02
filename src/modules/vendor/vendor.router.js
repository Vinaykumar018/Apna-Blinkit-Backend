const express = require("express");
const vendorController = require("./vendor.controller");
const {
  validateCreateVendor,
  validateAvailability,
} = require("./vendor.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");

const router = express.Router();

router.get("/health", vendorController.health);
router.get("/", vendorController.list);
router.get("/:id", vendorController.getById);
// Vendors are onboarded and activated by the Super Admin.
router.post("/", requireRoles("super_admin"), validateCreateVendor, vendorController.create);
// TODO(vendor app): also allow the vendor who owns this store, once users are linked to stores.
router.patch(
  "/:id/availability",
  requireRoles("super_admin"),
  validateAvailability,
  vendorController.updateAvailability
);

module.exports = router;
