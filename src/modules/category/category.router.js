const express = require("express");
const categoryController = require("./category.controller");
const { validateCreateCategory } = require("./category.validation");

const router = express.Router();

router.get("/health", categoryController.health);
router.get("/", categoryController.list);
router.post("/", validateCreateCategory, categoryController.create);

module.exports = router;
