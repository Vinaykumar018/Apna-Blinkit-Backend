const { requireFields, validateEnum } = require("../../utils/validation");
const { ORDER_STATUSES, PAYMENT_METHODS } = require("./order.modal");

function validateCreateOrder(req, res, next) {
  const err = requireFields(req.body, ["vendorId", "address", "paymentMethod"]);
  if (err) return next(err);

  const paymentErr = validateEnum(req.body.paymentMethod, PAYMENT_METHODS, "paymentMethod");
  return paymentErr ? next(paymentErr) : next();
}

function validateUpdateOrderStatus(req, res, next) {
  const err = requireFields(req.body, ["status"]);
  if (err) return next(err);

  const statusErr = validateEnum(req.body.status, ORDER_STATUSES, "status");
  return statusErr ? next(statusErr) : next();
}

module.exports = { validateCreateOrder, validateUpdateOrderStatus };
