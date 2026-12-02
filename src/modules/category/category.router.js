const express = require("express");
const categoryController = require("./category.controller");
const { validateCreateCategory } = require("./category.validation");
const { requireRoles } = require("../../middlewares/auth.middleware");

const router = express.Router();

router.get("/health", categoryController.health);
router.get("/", categoryController.list);
// Categories are part of the central catalogue, which only the Super Admin edits.
router.post("/", requireRoles("super_admin"), validateCreateCategory, categoryController.create);

module.exports = router;
