/**
 * Sign-up and sign-in for every user type.
 *
 *   customer          registers and is signed in at once
 *   vendor            registers with business details; waits for approval
 *   delivery_partner  registers with town and vehicle; waits for approval
 *   super_admin       never registers; created by the seeder or another admin
 *
 * Each app signs in only its own users ("app": customer | vendor | rider; the
 * admin panel uses POST /admin/login). Sessions: see session.service.js.
 */
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { signOnboardingToken, verifyOnboardingToken } = require("../../utils/jwt");
const auditRepository = require("../audit/audit.repository");
const vendorRepository = require("../vendor/vendor.repository");
const riderRepository = require("../rider/rider.repository");
const serviceAreaRepository = require("../serviceArea/serviceArea.repository");
const authRepository = require("./auth.repository");
const sessionService = require("./session.service");
const otpService = require("./otp.service");
const { APP_ROLES, sanitizeUser } = require("./auth.modal");

const BCRYPT_ROUNDS = 10;

// Compared against when no user matches, so a wrong phone takes as long as a
// wrong password and response times do not reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync("timing-equaliser-not-a-real-password", BCRYPT_ROUNDS);

const INVALID_CREDENTIALS = () => new ApiError(401, "Invalid credentials", [], "INVALID_CREDENTIALS");

function fieldError(field, message, status = 400) {
  return new ApiError(status, message, [{ field, message }], status === 409 ? "CONFLICT" : "VALIDATION_ERROR");
}

// ---------------------------------------------------------------- helpers

async function assertPhoneAndEmailFree(phone, email, db) {
  if (await authRepository.findUserByPhone(phone, db)) {
    throw fieldError("phone", "This phone number is already registered", 409);
  }
  if (email && (await authRepository.findUserByEmail(email, db))) {
    throw fieldError("email", "This email is already registered", 409);
  }
}

/** Why an account that knows its password still cannot sign in. */
async function inactiveAccountError(user, { includeResubmitToken = false } = {}) {
  let status = null;
  if (user.role === "vendor") {
    const vendor = await vendorRepository.findVendorByUserId(user.id);
    status = vendor?.status || "pending";
    if (status === "pending" || status === "rejected") {
      const detail = {
        status,
        businessName: vendor?.businessName ?? null,
        ownerName: vendor?.ownerName ?? null,
        categoryName: vendor?.categoryName ?? null,
        addressLine: vendor?.addressLine ?? null,
        locationCoords: vendor?.locationCoords ?? null,
        submittedAt: vendor?.submittedAt ?? vendor?.createdAt ?? null,
        rejectionReason: vendor?.rejectionReason ?? null,
      };
      if (includeResubmitToken && vendor) {
        detail.statusToken = signOnboardingToken(
          {
            phone: user.phone,
            kind: "vendor_status",
            userId: user.id,
            vendorId: vendor.id,
          },
          { expiresIn: "7d" }
        );
        if (status === "rejected") {
          detail.onboardingToken = signOnboardingToken({
            phone: user.phone,
            kind: "vendor_resubmit",
            userId: user.id,
            vendorId: vendor.id,
          });
        }
      }
      if (status === "pending") {
        return new ApiError(
          403,
          "Your registration is waiting for approval. We will let you know once it is approved.",
          [detail],
          "ACCOUNT_PENDING"
        );
      }
      return new ApiError(
        403,
        vendor?.rejectionReason || "Your registration was not approved. Please update your details and resubmit.",
        [detail],
        "ACCOUNT_REJECTED"
      );
    }
  } else if (user.role === "delivery_partner") {
    const rider = await riderRepository.findById(user.id);
    status = rider?.status || "pending";
    if (status === "pending" || status === "rejected") {
      const detail = {
        status,
        riderId: rider?.id ?? user.id,
        name: rider?.name ?? user.name,
        serviceAreaId: rider?.serviceAreaId ?? null,
        serviceAreaName: rider?.serviceAreaName ?? null,
        addressLine: rider?.addressLine ?? null,
        city: rider?.city ?? null,
        pincode: rider?.pincode ?? null,
        vehicleType: rider?.vehicleType ?? null,
        vehicleNumber: rider?.vehicleNumber ?? null,
        submittedAt: rider?.submittedAt ?? rider?.createdAt ?? null,
        rejectionReason: rider?.rejectionReason ?? null,
      };
      if (includeResubmitToken) {
        detail.statusToken = signOnboardingToken(
          {
            phone: user.phone,
            kind: "rider_status",
            userId: user.id,
          },
          { expiresIn: "7d" }
        );
        if (status === "rejected") {
          detail.onboardingToken = signOnboardingToken({
            phone: user.phone,
            kind: "rider_resubmit",
            userId: user.id,
          });
        }
      }
      if (status === "pending") {
        return new ApiError(
          403,
          "Your registration is waiting for approval. We will let you know once it is approved.",
          [detail],
          "ACCOUNT_PENDING"
        );
      }
      return new ApiError(
        403,
        rider?.rejectionReason || "Your registration was not approved. Please update your details and resubmit.",
        [detail],
        "ACCOUNT_REJECTED"
      );
    }
  }
  if (status === "pending") {
    return new ApiError(403, "Your registration is waiting for approval. We will let you know once it is approved.", [], "ACCOUNT_PENDING");
  }
  if (status === "rejected") {
    return new ApiError(403, "Your registration was not approved. Please contact support.", [], "ACCOUNT_REJECTED");
  }
  if (status === "suspended") {
    return new ApiError(403, "Your account is suspended. Please contact support.", [], "ACCOUNT_SUSPENDED");
  }
  return new ApiError(403, "Your account is disabled. Please contact support.", [], "ACCOUNT_DISABLED");
}

/**
 * Checks that run after the user has proved who they are (password or code):
 * the account belongs to this app and is allowed to sign in.
 */
async function assertCanSignIn(user, app, options) {
  if (user.role !== APP_ROLES[app]) {
    throw new ApiError(403, "This account cannot sign in to this app.", [], "WRONG_APP");
  }
  if (!user.is_active) throw await inactiveAccountError(user, options);
}

async function checkPassword(user, password) {
  const valid = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  return Boolean(user) && valid;
}

/** Password sign-in shared by the apps and the admin panel. */
async function signInWithPassword(req, { email, phone, password }, app) {
  const user = await authRepository.findUserByIdentifier({ email, phone });
  if (!(await checkPassword(user, password))) throw INVALID_CREDENTIALS();
  await assertCanSignIn(user, app);
  const tokens = await withTransaction((db) => sessionService.startSession(user, app, req, db));
  return { user: sanitizeUser(user), ...tokens };
}

/** The signed-in user with their vendor or rider profile. */
async function profileOf(user) {
  const data = sanitizeUser(user);
  if (user.role === "vendor") data.vendor = await vendorRepository.findVendorByUserId(user.id);
  if (user.role === "delivery_partner") data.deliveryPartner = await riderRepository.findById(user.id);
  return data;
}

// ---------------------------------------------------------------- registration

async function registerCustomer(req, res) {
  const { name, phone, email = null, password } = req.body;
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const result = await withTransaction(async (db) => {
    await assertPhoneAndEmailFree(phone, email, db);
    const user = await authRepository.createUser({ name, phone, email, passwordHash, role: "customer" }, db);
    const tokens = await sessionService.startSession(user, "customer", req, db);
    return { user: sanitizeUser(user), ...tokens };
  });
  return sendSuccess(res, { statusCode: 201, message: "Welcome! Your account is ready.", data: result });
}

/** A shop owner applies; the Super Admin approves the vendor before sign-in. */
async function registerVendor(req, res) {
  const {
    name,
    phone,
    email = null,
    password,
    onboardingToken,
    businessName,
    gstin = null,
    categoryName = null,
    addressLine = null,
    locationCoords = null,
    storePhotoKeys = [],
    aadhaarDocKey = null,
    businessProofDocKey = null,
    bankAccountNumber = null,
    ifscCode = null,
  } = req.body;

  let verifiedByOtp = false;
  if (onboardingToken) {
    try {
      const decoded = verifyOnboardingToken(onboardingToken);
      if (decoded.kind !== "vendor_register" || decoded.phone !== phone) {
        throw new Error("Onboarding token mismatch");
      }
      verifiedByOtp = true;
    } catch {
      throw new ApiError(401, "Your OTP verification expired. Verify your mobile number again.", [], "INVALID_ONBOARDING_TOKEN");
    }
  } else if (!password) {
    throw fieldError("password", "password is required");
  }

  const secret = password || crypto.randomBytes(32).toString("hex");
  const passwordHash = await bcrypt.hash(secret, BCRYPT_ROUNDS);
  const result = await withTransaction(async (db) => {
    await assertPhoneAndEmailFree(phone, email, db);
    const user = await authRepository.createUser(
      { name, phone, email, passwordHash, role: "vendor", isActive: false },
      db
    );
    if (verifiedByOtp) {
      await authRepository.markPhoneVerified(user.id, db);
    }
    const vendorId = await vendorRepository.createVendor(
      {
        userId: user.id,
        businessName,
        ownerName: name,
        phone,
        email,
        gstin,
        categoryName,
        addressLine,
        locationCoords,
        storePhotoKeys,
        aadhaarDocKey,
        // The API field is businessProofDocKey; the vendor repository's name is businessProofKey.
        businessProofKey: businessProofDocKey,
        bankAccountNumber,
        ifscCode,
        submittedAt: new Date(),
      },
      db
    );
    await auditRepository.record(db, {
      actorId: user.id,
      action: "vendor.register",
      entityType: "vendor",
      entityId: vendorId,
      after: { businessName, phone, categoryName },
    });
    const vendor = await vendorRepository.findVendorById(vendorId, db);
    const statusToken = verifiedByOtp
      ? signOnboardingToken(
          { phone: user.phone, kind: "vendor_status", userId: user.id, vendorId },
          { expiresIn: "7d" }
        )
      : undefined;
    return { user: sanitizeUser(user), vendor, ...(statusToken ? { statusToken } : {}) };
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Registration received. You can sign in once our team approves your shop.",
    data: result,
  });
}

/** A rider applies for a town; the Super Admin approves them before sign-in. */
async function registerRider(req, res) {
  const {
    name,
    phone,
    email = null,
    password,
    onboardingToken,
    serviceAreaId: requestedAreaId = null,
    vehicleType,
    vehicleNumber = null,
    addressLine = null,
    city = null,
    pincode = null,
    profilePhotoKey = null,
    identityDocKey = null,
    licenceDocKey = null,
    rcDocKey = null,
    bankAccountHolder = null,
    bankAccountNumber = null,
    ifscCode = null,
    bankName = null,
  } = req.body;

  let verifiedByOtp = false;
  if (onboardingToken) {
    try {
      const decoded = verifyOnboardingToken(onboardingToken);
      if (decoded.kind !== "rider_register" || decoded.phone !== phone) {
        throw new Error("Onboarding token mismatch");
      }
      verifiedByOtp = true;
    } catch {
      throw new ApiError(401, "Your OTP verification expired. Verify your mobile number again.", [], "INVALID_ONBOARDING_TOKEN");
    }
  } else if (!password) {
    throw fieldError("password", "password is required");
  }

  let serviceAreaId = requestedAreaId;
  if (!serviceAreaId && !verifiedByOtp) {
    throw fieldError("serviceAreaId", "serviceAreaId is required");
  }

  const secret = password || crypto.randomBytes(32).toString("hex");
  const passwordHash = await bcrypt.hash(secret, BCRYPT_ROUNDS);
  const result = await withTransaction(async (db) => {
    if (!serviceAreaId && verifiedByOtp) {
      const activeAreas = await serviceAreaRepository.listAreas({ activeOnly: true });
      const pool = activeAreas.length ? activeAreas : await serviceAreaRepository.listAreas();
      const matched = city
        ? pool.find((area) => area.name.toLowerCase() === city.trim().toLowerCase())
        : null;
      serviceAreaId = (matched || pool[0])?.id || null;
    }
    if (!serviceAreaId || !(await serviceAreaRepository.findAreaById(serviceAreaId, db))) {
      throw fieldError("serviceAreaId", "Service area not found");
    }
    await assertPhoneAndEmailFree(phone, email, db);
    const user = await authRepository.createUser(
      { name, phone, email, passwordHash, role: "delivery_partner", isActive: false },
      db
    );
    if (verifiedByOtp) {
      await authRepository.markPhoneVerified(user.id, db);
    }
    await riderRepository.createProfile(
      {
        userId: user.id,
        serviceAreaId,
        vehicleType,
        vehicleNumber,
        addressLine,
        city,
        pincode,
        profilePhotoKey,
        identityDocKey,
        licenceDocKey,
        rcDocKey,
        bankAccountHolder,
        bankAccountNumber,
        ifscCode,
        bankName,
        submittedAt: new Date(),
      },
      db
    );
    await auditRepository.record(db, {
      actorId: user.id,
      action: "delivery_partner.register",
      entityType: "delivery_partner",
      entityId: user.id,
      after: { serviceAreaId, vehicleType, city },
    });
    const statusToken = verifiedByOtp
      ? signOnboardingToken(
          { phone: user.phone, kind: "rider_status", userId: user.id },
          { expiresIn: "7d" }
        )
      : undefined;
    return {
      user: sanitizeUser(user),
      deliveryPartner: await riderRepository.findById(user.id, db),
      ...(statusToken ? { statusToken } : {}),
    };
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Registration received. You can sign in once our team approves you.",
    data: result,
  });
}

// ---------------------------------------------------------------- sign in and out

async function login(req, res) {
  const data = await signInWithPassword(req, req.body, req.body.app);
  return sendSuccess(res, { message: "Signed in", data });
}

async function refresh(req, res) {
  const tokens = await sessionService.refresh(req.body.refreshToken);
  return sendSuccess(res, { message: "Session renewed", data: tokens });
}

async function logout(req, res) {
  await authRepository.revokeSession(req.user.sessionId, "logout");
  return sendSuccess(res, { message: "Signed out" });
}

async function logoutAll(req, res) {
  const count = await authRepository.revokeAllSessions(req.user.id, "logout_all");
  return sendSuccess(res, { message: "Signed out on all devices", data: { sessionsEnded: count } });
}

async function listSessions(req, res) {
  const sessions = await authRepository.listActiveSessions(req.user.id);
  const data = sessions.map((s) => ({
    id: s.id,
    app: s.app,
    userAgent: s.user_agent,
    ipAddress: s.ip_address,
    createdAt: s.created_at,
    lastUsedAt: s.last_used_at,
    expiresAt: s.expires_at,
    isCurrent: s.id === req.user.sessionId,
  }));
  return sendSuccess(res, { message: "Signed-in devices fetched", data });
}

async function revokeOneSession(req, res) {
  const ended = await authRepository.revokeSession(req.params.id, "logout_device", undefined, { userId: req.user.id });
  if (!ended) throw new ApiError(404, "Session not found");
  return sendSuccess(res, { message: "Device signed out" });
}

// ---------------------------------------------------------------- profile and password

async function me(req, res) {
  const user = await authRepository.findUserById(req.user.id);
  return sendSuccess(res, { message: "Profile fetched", data: await profileOf(user) });
}

async function updateMe(req, res) {
  const { name, email } = req.body;
  const user = await withTransaction(async (db) => {
    if (email) {
      const owner = await authRepository.findUserByEmail(email, db);
      if (owner && owner.id !== req.user.id) throw fieldError("email", "This email is already registered", 409);
    }
    return authRepository.updateProfile(req.user.id, { name, email }, db);
  });
  return sendSuccess(res, { message: "Profile updated", data: await profileOf(user) });
}

async function updateMyPreferences(req, res) {
  const { preferredLanguage, notificationsEnabled } = req.body;
  const user = await authRepository.updatePreferences(req.user.id, {
    preferredLanguage,
    notificationsEnabled,
  });
  return sendSuccess(res, { message: "Preferences updated", data: await profileOf(user) });
}

/** Change password; every other device is signed out. */
async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.body;
  const user = await authRepository.findUserById(req.user.id);
  if (!(await checkPassword(user, currentPassword))) {
    throw fieldError("currentPassword", "Current password is wrong", 400);
  }
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await withTransaction(async (db) => {
    await authRepository.setPassword(user.id, passwordHash, db);
    await authRepository.revokeAllSessions(user.id, "password_changed", db, { exceptSessionId: req.user.sessionId });
  });
  return sendSuccess(res, { message: "Password changed. Other devices have been signed out." });
}

// ---------------------------------------------------------------- one-time codes

const CODE_SENT_MESSAGE = "If this number has an account, a code has been sent to it.";

/** Send a sign-in or password-reset code. Never reveals whether the number is registered. */
async function requestOtp(req, res) {
  const { phone, purpose, app } = req.body;
  const user = await authRepository.findUserByPhone(phone);
  if (!otpService.isEnabled()) {
    await otpService.send(phone, purpose); // throws the "not available" error
  }
  if (user || (purpose === "login" && (app === "vendor" || app === "rider"))) {
    await otpService.send(phone, purpose);
  }
  return sendSuccess(res, { message: CODE_SENT_MESSAGE });
}

async function loginWithOtp(req, res) {
  const { phone, code, app } = req.body;
  const valid = await otpService.verify(phone, "login", code);
  if (!valid) throw new ApiError(401, "The code is wrong or has expired", [], "INVALID_CODE");
  const user = await authRepository.findUserByPhone(phone);
  if (!user) {
    if (app === "vendor" || app === "rider") {
      const onboardingToken = signOnboardingToken({ phone, kind: `${app}_register` });
      return sendSuccess(res, {
        message:
          app === "vendor"
            ? "Phone verified. Complete your store registration."
            : "Phone verified. Complete your partner registration.",
        data: { isNewUser: true, phone, onboardingToken },
      });
    }
    throw new ApiError(401, "The code is wrong or has expired", [], "INVALID_CODE");
  }
  await assertCanSignIn(user, app, { includeResubmitToken: true });
  const tokens = await withTransaction(async (db) => {
    await authRepository.markPhoneVerified(user.id, db);
    return sessionService.startSession(user, app, req, db);
  });
  return sendSuccess(res, { message: "Signed in", data: { user: sanitizeUser(user), ...tokens } });
}

/** Set a new password with a code sent by SMS; every device is signed out. */
async function resetPassword(req, res) {
  const { phone, code, newPassword } = req.body;
  const valid = await otpService.verify(phone, "password_reset", code);
  const user = valid ? await authRepository.findUserByPhone(phone) : null;
  if (!user) throw new ApiError(401, "The code is wrong or has expired", [], "INVALID_CODE");
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await withTransaction(async (db) => {
    await authRepository.setPassword(user.id, passwordHash, db);
    await authRepository.markPhoneVerified(user.id, db);
    await authRepository.revokeAllSessions(user.id, "password_reset", db);
  });
  return sendSuccess(res, { message: "Password changed. Please sign in with your new password." });
}

async function requestPhoneVerification(req, res) {
  await otpService.send(req.user.phone, "verify_phone");
  return sendSuccess(res, { message: "A code has been sent to your phone." });
}

async function verifyPhone(req, res) {
  const valid = await otpService.verify(req.user.phone, "verify_phone", req.body.code);
  if (!valid) throw new ApiError(400, "The code is wrong or has expired", [], "INVALID_CODE");
  await authRepository.markPhoneVerified(req.user.id);
  const user = await authRepository.findUserById(req.user.id);
  return sendSuccess(res, { message: "Phone number verified", data: await profileOf(user) });
}

function health(req, res) {
  return sendSuccess(res, { message: "Auth module is ready", data: { otpEnabled: otpService.isEnabled() } });
}

module.exports = {
  health,
  registerCustomer,
  registerVendor,
  registerRider,
  login,
  refresh,
  logout,
  logoutAll,
  listSessions,
  revokeOneSession,
  me,
  updateMe,
  updateMyPreferences,
  changePassword,
  requestOtp,
  loginWithOtp,
  resetPassword,
  requestPhoneVerification,
  verifyPhone,
  signInWithPassword,
};
