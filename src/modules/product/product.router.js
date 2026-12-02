const express = require("express");
const productController = require("./product.controller");
const { validateCreateProduct } = require("./product.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");

const router = express.Router();

router.get("/health", productController.health);
router.get("/", productController.list);
router.get("/:id", productController.getById);
// The product master is controlled by the Super Admin (decision D-022).
router.post("/", requireRoles("super_admin"), validateCreateProduct, productController.create);

module.exports = router;
