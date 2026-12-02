const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { authenticateCredentials } = require("../auth/auth.controller");
const { sanitizeUser } = require("../auth/auth.modal");
const authRepository = require("../auth/auth.repository");
const adminRepository = require("./admin.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Admin module is ready" });
}

async function login(req, res) {
  const { email, phone, password } = req.body;
  const authData = await authenticateCredentials({
    email,
    phone,
    password,
    requiredRole: "super_admin",
  });

  return sendSuccess(res, {
    message: "Admin login successful",
    data: authData,
  });
}

async function me(req, res) {
  const admin = await authRepository.findUserById(req.user.id);
  if (!admin) {
    throw new ApiError(404, "Admin user not found");
  }

  return sendSuccess(res, {
    message: "Admin profile fetched",
    data: sanitizeUser(admin),
  });
}

async function getDashboard(req, res) {
  const stats = await adminRepository.getDashboardStats();
  return sendSuccess(res, {
    message: "Admin dashboard stats fetched",
    data: stats,
  });
}

module.exports = { health, login, me, getDashboard };
