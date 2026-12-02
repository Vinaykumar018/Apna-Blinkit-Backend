const ApiError = require("../../utils/ApiError");
const { requireFields, validateEnum } = require("../../utils/validation");
const { PUBLIC_REGISTER_ROLES } = require("./auth.modal");

function validateLogin(req, res, next) {
  const { email, phone, password } = req.body || {};
  const hasIdentifier =
    (typeof email === "string" && email.trim()) ||
    (typeof phone === "string" && phone.trim());

  if (!hasIdentifier) {
    return next(new ApiError(400, "email or phone is required"));
  }
  if (!password || typeof password !== "string") {
    return next(new ApiError(400, "password is required"));
  }
  return next();
}

function validateRegister(req, res, next) {
  const err = requireFields(req.body, ["name", "phone", "password"]);
  if (err) return next(err);

  if (typeof req.body.password !== "string" || req.body.password.length < 6) {
    return next(new ApiError(400, "password must be at least 6 characters"));
  }

  if (req.body.role) {
    const roleErr = validateEnum(req.body.role, PUBLIC_REGISTER_ROLES, "role");
    if (roleErr) return next(roleErr);
  }
  return next();
}

module.exports = { validateLogin, validateRegister };
