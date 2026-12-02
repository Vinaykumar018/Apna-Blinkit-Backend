const ApiError = require("../../utils/ApiError");
const { requireFields, validateEnum } = require("../../utils/validation");
const { DELIVERY_STATUSES } = require("./delivery.modal");

function validateAvailability(req, res, next) {
  if (typeof req.body?.isOnline !== "boolean") {
    return next(new ApiError(400, "isOnline must be a boolean"));
  }
  return next();
}

function validateDeliveryStatus(req, res, next) {
  const err = requireFields(req.body, ["status"]);
  if (err) return next(err);

  const statusErr = validateEnum(req.body.status, DELIVERY_STATUSES, "status");
  return statusErr ? next(statusErr) : next();
}

module.exports = { validateAvailability, validateDeliveryStatus };
