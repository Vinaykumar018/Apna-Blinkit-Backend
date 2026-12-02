const express = require("express");
const authController = require("./auth.controller");
const { validateLogin, validateRegister } = require("./auth.validation");
const { authenticate } = require("../../middlewares/auth.middleware");

const router = express.Router();

router.get("/health", authController.health);
router.post("/register", validateRegister, authController.register);
router.post("/login", validateLogin, authController.login);
router.get("/me", authenticate, authController.me);

module.exports = router;
