const express = require("express");
const orderController = require("./order.controller");
const {
  validateCreateOrder,
  validateUpdateOrderStatus,
} = require("./order.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");

const router = express.Router();

router.get("/health", orderController.health);
// Customers see only their own orders (enforced in the controller); admins see all.
// TODO(vendor/rider apps): add vendor and delivery_partner access scoped to their own orders.
router.get("/", requireRoles("super_admin", "customer"), orderController.list);
router.get("/:id", requireRoles("super_admin", "customer"), orderController.getById);
router.post("/", requireRoles("customer"), validateCreateOrder, orderController.create);
router.patch(
  "/:id/status",
  requireRoles("super_admin"),
  validateUpdateOrderStatus,
  orderController.updateStatus
);

module.exports = router;
