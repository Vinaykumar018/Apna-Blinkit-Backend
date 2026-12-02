const express = require("express");
const cartController = require("./cart.controller");
const { validateAddItem } = require("./cart.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");

const router = express.Router();

router.get("/health", cartController.health);
// A cart always belongs to the signed-in customer.
router.get("/", requireRoles("customer"), cartController.get);
router.post("/items", requireRoles("customer"), validateAddItem, cartController.addItem);
router.delete("/items/:itemId", requireRoles("customer"), cartController.removeItem);

module.exports = router;
