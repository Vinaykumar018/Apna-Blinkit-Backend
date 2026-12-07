const { validateAdminLogin } = require("../auth/auth.validation");

function validateDashboardQuery(req, res, next) {
  return next();
}

module.exports = { validateAdminLogin, validateDashboardQuery };
