const express = require("express");
const adminController = require("./admin.controller");
const { validateDashboardQuery } = require("./admin.validation");

const router = express.Router();

router.get("/health", adminController.health);
router.get("/dashboard", validateDashboardQuery, adminController.getDashboard);

module.exports = router;
