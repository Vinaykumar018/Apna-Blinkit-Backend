const express = require("express");
const vendorController = require("./vendor.controller");
const {
  validateCreateVendor,
  validateAvailability,
} = require("./vendor.validation");

const router = express.Router();

router.get("/health", vendorController.health);
router.get("/", vendorController.list);
router.get("/:id", vendorController.getById);
router.post("/", validateCreateVendor, vendorController.create);
router.patch("/:id/availability", validateAvailability, vendorController.updateAvailability);

module.exports = router;
