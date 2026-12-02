const express = require("express");
const authRouter = require("./auth/auth.router");
const adminRouter = require("./admin/admin.router");
const categoryRouter = require("./category/category.router");
const productRouter = require("./product/product.router");
const vendorRouter = require("./vendor/vendor.router");
const cartRouter = require("./cart/cart.router");
const orderRouter = require("./order/order.router");
const deliveryRouter = require("./delivery/delivery.router");

const router = express.Router();

router.use("/auth", authRouter);
router.use("/admin", adminRouter);
router.use("/categories", categoryRouter);
router.use("/products", productRouter);
router.use("/vendors", vendorRouter);
router.use("/cart", cartRouter);
router.use("/orders", orderRouter);
router.use("/delivery", deliveryRouter);

module.exports = router;
