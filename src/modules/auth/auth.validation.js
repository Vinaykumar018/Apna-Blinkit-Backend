const ApiError = require("../../utils/ApiError");
const { AUTH_ROLES } = require("./auth.modal");

function validateLogin(req, res, next) {
  const { phone } = req.body || {};
  if (!phone || typeof phone !== "string" || !phone.trim()) {
    return next(new ApiError(400, "phone is required"));
  }
  return next();
}

function validateRegister(req, res, next) {
  const { name, phone, role } = req.body || {};
  if (!name || typeof name !== "string" || !name.trim()) {
    return next(new ApiError(400, "name is required"));
  }
  if (!phone || typeof phone !== "string" || !phone.trim()) {
    return next(new ApiError(400, "phone is required"));
  }
  if (role && !AUTH_ROLES.includes(role)) {
    return next(new ApiError(400, `role must be one of: ${AUTH_ROLES.join(", ")}`));
  }
  return next();
}

module.exports = { validateLogin, validateRegister };
