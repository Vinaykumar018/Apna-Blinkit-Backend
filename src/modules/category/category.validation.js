const { requireFields } = require("../../utils/validation");

function validateCreateCategory(req, res, next) {
  const err = requireFields(req.body, ["name"]);
  return err ? next(err) : next();
}

module.exports = { validateCreateCategory };
