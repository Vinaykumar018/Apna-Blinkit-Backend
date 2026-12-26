const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { signInWithPassword } = require("../auth/auth.controller");
const { sanitizeUser } = require("../auth/auth.modal");
const authRepository = require("../auth/auth.repository");
const adminRepository = require("./admin.repository");
const notifications = require("../notification/notification.repository");
const env = require("../../config/env");

function health(req, res) {
  return sendSuccess(res, { message: "Admin module is ready" });
}

async function login(req, res) {
  const authData = await signInWithPassword(req, req.body, "admin");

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

async function getNotificationSummary(req, res) {
  const stats = await notifications.getSummary();
  return sendSuccess(res, {
    message: "Push notification summary fetched",
    data: { provider: env.push.provider, ...stats },
  });
}

async function getReport(req, res) {
  const report = await adminRepository.getReport(Number(req.query.days ?? 7));
  return sendSuccess(res, { message: "Admin report fetched", data: report });
}

module.exports = { health, login, me, getDashboard, getNotificationSummary, getReport };
