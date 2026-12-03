const express = require("express");
const deliveryController = require("./delivery.controller");
const riderController = require("../rider/rider.controller");
const {
  validateAvailability,
  validateDeliveryStatus,
} = require("./delivery.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");

const router = express.Router();
const rider = requireRoles("delivery_partner");

router.get("/health", deliveryController.health);
router.get("/assigned", rider, deliveryController.getAssigned);
router.patch("/availability", rider, validateAvailability, riderController.setOnline);
router.patch(
  "/orders/:orderId/status",
  rider,
  validateDeliveryStatus,
  deliveryController.updateOrderStatus
);

module.exports = router;
