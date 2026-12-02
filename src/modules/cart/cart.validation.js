const ApiError = require("../../utils/ApiError");
const { requireFields } = require("../../utils/validation");

function validateAddItem(req, res, next) {
  const err = requireFields(req.body, ["productId", "quantity"]);
  if (err) return next(err);

  if (!Number.isInteger(req.body.quantity) || req.body.quantity <= 0) {
    return next(new ApiError(400, "quantity must be a positive integer"));
  }
  return next();
}

module.exports = { validateAddItem };
