const express = require("express");
const cartController = require("./cart.controller");
const { validateAddItem } = require("./cart.validation");

const router = express.Router();

router.get("/health", cartController.health);
router.get("/", cartController.get);
router.post("/items", validateAddItem, cartController.addItem);
router.delete("/items/:itemId", cartController.removeItem);

module.exports = router;
