const ApiError = require("../../utils/ApiError");
const { requireFields } = require("../../utils/validation");

function validateCreateProduct(req, res, next) {
  const err = requireFields(req.body, ["name", "price"]);
  if (err) return next(err);

  if (typeof req.body.price !== "number" || req.body.price <= 0) {
    return next(new ApiError(400, "price must be a positive number"));
  }
  return next();
}

module.exports = { validateCreateProduct };
