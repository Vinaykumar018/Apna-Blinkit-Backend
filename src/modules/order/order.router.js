const express = require("express");
const orderController = require("./order.controller");
const {
  validateCreateOrder,
  validateUpdateOrderStatus,
} = require("./order.validation");

const router = express.Router();

router.get("/health", orderController.health);
router.get("/", orderController.list);
router.get("/:id", orderController.getById);
router.post("/", validateCreateOrder, orderController.create);
router.patch("/:id/status", validateUpdateOrderStatus, orderController.updateStatus);

module.exports = router;
