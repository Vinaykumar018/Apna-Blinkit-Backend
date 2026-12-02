const express = require("express");
const productController = require("./product.controller");
const { validateCreateProduct } = require("./product.validation");

const router = express.Router();

router.get("/health", productController.health);
router.get("/", productController.list);
router.get("/:id", productController.getById);
router.post("/", validateCreateProduct, productController.create);

module.exports = router;
