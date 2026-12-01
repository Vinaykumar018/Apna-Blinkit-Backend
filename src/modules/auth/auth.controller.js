const { sendSuccess } = require("../../utils/apiResponse");
const authRepository = require("./auth.repository");

function health(req, res) {
  return sendSuccess(res, { message: "Auth module is ready" });
}

async function register(req, res) {
  const { name, phone, role = "customer" } = req.body;
  const user = await authRepository.createUser({ name, phone, role });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Auth register endpoint initialized",
    data: user,
  });
}

async function login(req, res) {
  const { phone } = req.body;
  const user = await authRepository.findUserByPhone(phone);
  return sendSuccess(res, {
    message: "Auth login endpoint initialized",
    data: { phone, user },
  });
}

module.exports = { health, register, login };
