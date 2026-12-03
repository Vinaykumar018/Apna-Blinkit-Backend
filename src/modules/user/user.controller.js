const bcrypt = require("bcryptjs");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const authRepository = require("../auth/auth.repository");
const vendorRepository = require("../vendor/vendor.repository");
const riderRepository = require("../rider/rider.repository");
const userRepository = require("./user.repository");

async function getUserOr404(id, db) {
  const user = await userRepository.findUser(id, db);
  if (!user) throw new ApiError(404, "User not found");
  return user;
}

async function list(req, res) {
  const { items, total } = await userRepository.listUsers(req.validQuery);
  return sendSuccess(res, { message: "Users fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  const user = await getUserOr404(req.params.id);
  if (user.role === "vendor") user.vendor = await vendorRepository.findVendorByUserId(user.id);
  if (user.role === "delivery_partner") user.deliveryPartner = await riderRepository.findById(user.id);
  return sendSuccess(res, { message: "User fetched", data: user });
}

/**
 * Turn sign-in on or off for a customer or a staff account. Vendors and riders
 * go through their approval instead, so their profile and sign-in never disagree.
 */
async function changeStatus(req, res) {
  const { isActive, reason = null } = req.body;
  const user = await withTransaction(async (db) => {
    const before = await getUserOr404(req.params.id, db);
    if (before.id === req.user.id) {
      throw new ApiError(409, "You cannot change your own account status");
    }
    if (before.role === "vendor" || before.role === "delivery_partner") {
      throw new ApiError(409, "Use the vendor or delivery partner approval for this account");
    }
    if (!isActive && !reason) {
      throw new ApiError(400, "A reason is required to disable an account", [
        { field: "reason", message: "reason is required" },
      ], "VALIDATION_ERROR");
    }
    await authRepository.setUserActive(before.id, isActive, db);
    const after = await userRepository.findUser(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: isActive ? "user.enable" : "user.disable",
      entityType: "user",
      entityId: before.id,
      before: { isActive: before.isActive },
      after: { isActive, reason },
    });
    return after;
  });
  return sendSuccess(res, { message: isActive ? "Account enabled" : "Account disabled", data: user });
}

/** Sign a user out on every device, e.g. after a lost phone. */
async function revokeSessions(req, res) {
  const count = await withTransaction(async (db) => {
    const user = await getUserOr404(req.params.id, db);
    const ended = await authRepository.revokeAllSessions(user.id, "revoked_by_admin", db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "user.sessions.revoke",
      entityType: "user",
      entityId: user.id,
      after: { sessionsEnded: ended },
    });
    return ended;
  });
  return sendSuccess(res, { message: "User signed out on all devices", data: { sessionsEnded: count } });
}

/** Create another Super Admin. Recorded in the audit log with who created it. */
async function createStaff(req, res) {
  const { name, phone, email = null, password } = req.body;
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await withTransaction(async (db) => {
    if (await authRepository.findUserByPhone(phone, db)) {
      throw new ApiError(409, "This phone number is already registered", [{ field: "phone", message: "already registered" }], "CONFLICT");
    }
    if (email && (await authRepository.findUserByEmail(email, db))) {
      throw new ApiError(409, "This email is already registered", [{ field: "email", message: "already registered" }], "CONFLICT");
    }
    const created = await authRepository.createUser({ name, phone, email, passwordHash, role: "super_admin" }, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "user.staff.create",
      entityType: "user",
      entityId: created.id,
      after: { name, phone, email, role: "super_admin" },
    });
    return userRepository.findUser(created.id, db);
  });
  return sendSuccess(res, { statusCode: 201, message: "Staff account created", data: user });
}

module.exports = { list, getById, changeStatus, revokeSessions, createStaff };
