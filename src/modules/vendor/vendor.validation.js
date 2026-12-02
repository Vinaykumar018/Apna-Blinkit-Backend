const ApiError = require("../../utils/ApiError");
const { requireFields } = require("../../utils/validation");

function validateCreateVendor(req, res, next) {
  const err = requireFields(req.body, ["shopName", "ownerName", "phone", "town"]);
  return err ? next(err) : next();
}

function validateAvailability(req, res, next) {
  if (typeof req.body?.isOpen !== "boolean") {
    return next(new ApiError(400, "isOpen must be a boolean"));
  }
  return next();
}

module.exports = { validateCreateVendor, validateAvailability };
