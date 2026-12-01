const express = require("express");
const authRouter = require("./auth/auth.router");
const adminRouter = require("./admin/admin.router");

const router = express.Router();

router.use("/auth", authRouter);
router.use("/admin", adminRouter);

module.exports = router;
