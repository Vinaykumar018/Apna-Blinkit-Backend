const express = require("express");
const deliveryController = require("./delivery.controller");
const {
  validateAvailability,
  validateDeliveryStatus,
} = require("./delivery.validation");

const router = express.Router();

router.get("/health", deliveryController.health);
router.get("/assigned", deliveryController.getAssigned);
router.patch("/availability", validateAvailability, deliveryController.updateAvailability);
router.patch("/orders/:orderId/status", validateDeliveryStatus, deliveryController.updateOrderStatus);

module.exports = router;
