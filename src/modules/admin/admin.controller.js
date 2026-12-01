const { sendSuccess } = require("../../utils/apiResponse");
const adminRepository = require("./admin.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Admin module is ready" });
}

async function getDashboard(req, res) {
  const stats = await adminRepository.getDashboardStats();
  return sendSuccess(res, {
    message: "Admin dashboard endpoint initialized",
    data: stats,
  });
}

module.exports = { health, getDashboard };
