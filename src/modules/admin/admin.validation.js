const { validateLogin } = require("../auth/auth.validation");

function validateDashboardQuery(req, res, next) {
  return next();
}

module.exports = {
  validateAdminLogin: validateLogin,
  validateDashboardQuery,
};
