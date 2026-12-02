const bcrypt = require("bcryptjs");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { signToken } = require("../../utils/jwt");
const { APPROVAL_REQUIRED_ROLES, sanitizeUser } = require("./auth.modal");
const authRepository = require("./auth.repository");

function buildAuthPayload(user) {
  const safeUser = sanitizeUser(user);
  const token = signToken({
    id: safeUser.id,
    role: safeUser.role,
    phone: safeUser.phone,
    email: safeUser.email,
  });
  return { user: safeUser, token };
}

// Compared against when no user matches, so a wrong email takes as long as a
// wrong password and response times do not reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync("timing-equaliser-not-a-real-password", 10);

async function authenticateCredentials({ email, phone, password, requiredRole = null }) {
  const user = await authRepository.findUserByIdentifier({ email, phone });
  const isPasswordValid = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !isPasswordValid) {
    throw new ApiError(401, "Invalid credentials");
  }

  // Only someone who knows the password learns that the account is inactive.
  if (!user.is_active) {
    throw new ApiError(403, "Account is inactive or awaiting approval");
  }

  if (requiredRole && user.role !== requiredRole) {
    throw new ApiError(403, "Access denied: admin privileges required");
  }

  return buildAuthPayload(user);
}

function health(req, res) {
  return sendSuccess(res, { message: "Auth module is ready" });
}

async function register(req, res) {
  const { name, email = null, phone, password, role = "customer" } = req.body;

  const existingPhone = await authRepository.findUserByPhone(phone.trim());
  if (existingPhone) {
    throw new ApiError(409, "Phone number is already registered");
  }

  if (email) {
    const existingEmail = await authRepository.findUserByEmail(email.trim());
    if (existingEmail) {
      throw new ApiError(409, "Email is already registered");
    }
  }

  const passwordHash = await bcrypt.hash(password, 10);
  // Vendors and delivery partners must be verified and activated by the Super Admin
  // before they can sign in (docs: partner onboarding and rider onboarding).
  const needsApproval = APPROVAL_REQUIRED_ROLES.includes(role);
  const user = await authRepository.createUser({
    name,
    email,
    phone,
    passwordHash,
    role,
    isActive: !needsApproval,
  });

  if (needsApproval) {
    return sendSuccess(res, {
      statusCode: 201,
      message: "Registration received. You can sign in after an admin approves your account.",
      data: { user: sanitizeUser(user), token: null },
    });
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: "User registered successfully",
    data: buildAuthPayload(user),
  });
}

async function login(req, res) {
  const { email, phone, password } = req.body;
  const authData = await authenticateCredentials({ email, phone, password });
  return sendSuccess(res, {
    message: "Login successful",
    data: authData,
  });
}

async function me(req, res) {
  const user = await authRepository.findUserById(req.user.id);
  if (!user) {
    throw new ApiError(404, "User not found");
  }
  return sendSuccess(res, {
    message: "Profile fetched",
    data: sanitizeUser(user),
  });
}

module.exports = {
  health,
  register,
  login,
  me,
  authenticateCredentials,
};
