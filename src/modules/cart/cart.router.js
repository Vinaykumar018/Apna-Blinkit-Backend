const express = require("express");
const controller = require("./cart.controller");
const { body, idParam } = require("../../utils/schema");

// Customer app: mounted at /api/v1/customer/cart for signed-in customers.
// The cart is always the signed-in customer's own.
const router = express.Router();
router.get("/", controller.get);
router.delete("/", controller.clear);
router.put(
  "/items/:listingId",
  idParam("listingId"),
  body({ quantity: { type: "number", integer: true, min: 0, max: 1000, required: true } }),
  controller.setItem
);
router.delete("/items/:listingId", idParam("listingId"), controller.removeItem);

module.exports = router;
