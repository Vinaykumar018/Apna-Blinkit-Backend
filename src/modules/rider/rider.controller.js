const crypto = require("node:crypto");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const { assertApprovalChange } = require("../../utils/approval");
const { signOnboardingToken } = require("../../utils/jwt");
const storage = require("../../services/storage");
const auditRepository = require("../audit/audit.repository");
const authRepository = require("../auth/auth.repository");
const sessionService = require("../auth/session.service");
const { sanitizeUser } = require("../auth/auth.modal");
const serviceAreaRepository = require("../serviceArea/serviceArea.repository");
const riderRepository = require("./rider.repository");

async function getRiderOr404(id, db, options) {
  const rider = await riderRepository.findById(id, db, options);
  if (!rider) throw new ApiError(404, "Delivery partner not found");
  return rider;
}

// ---------------------------------------------------------------- admin

async function list(req, res) {
  const { items, total } = await riderRepository.list(req.validQuery);
  return sendSuccess(res, { message: "Delivery partners fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  const rider = await getRiderOr404(req.params.id);
  // Onboarding documents, as links staff can open to check them.
  const documents = [
    { kind: "profile_photo", key: rider.profilePhotoKey },
    { kind: "identity", key: rider.identityDocKey },
    { kind: "licence", key: rider.licenceDocKey },
    { kind: "rc", key: rider.rcDocKey },
  ]
    .filter((doc) => doc.key)
    .map((doc) => ({ ...doc, url: storage.publicUrl(doc.key) }));
  return sendSuccess(res, { message: "Delivery partner fetched", data: { ...rider, documents } });
}

async function update(req, res) {
  const rider = await withTransaction(async (db) => {
    const before = await getRiderOr404(req.params.id, db, { lock: true });
    if (req.body.serviceAreaId && !(await serviceAreaRepository.findAreaById(req.body.serviceAreaId, db))) {
      throw new ApiError(400, "Service area not found", [{ field: "serviceAreaId", message: "Service area not found" }], "VALIDATION_ERROR");
    }
    await riderRepository.update(before.id, req.body, db);
    const after = await riderRepository.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.update",
      entityType: "delivery_partner",
      entityId: before.id,
      before,
      after,
    });
    return after;
  });
  return sendSuccess(res, { message: "Delivery partner updated", data: rider });
}

/** Approve, reject, suspend or reinstate a rider; their sign-in follows. */
async function changeStatus(req, res) {
  const { status, reason = null } = req.body;
  const rider = await withTransaction(async (db) => {
    const before = await getRiderOr404(req.params.id, db, { lock: true });
    assertApprovalChange("delivery partner", before.status, status, reason);
    await riderRepository.setStatus(before.id, status, db, status === "rejected" ? reason : null);
    await authRepository.setUserActive(before.id, status === "active", db);
    const after = await riderRepository.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: `delivery_partner.status.${status}`,
      entityType: "delivery_partner",
      entityId: before.id,
      before: { status: before.status },
      after: { status, reason },
    });
    return after;
  });
  return sendSuccess(res, { message: `Delivery partner is now ${status}`, data: rider });
}

// ---------------------------------------------------------------- onboarding

async function uploadOnboardingFile(req, res) {
  const { extension, contentType, body } = req.onboardingFile;
  const kind = req.query.kind || "document";
  const key = `rider-onboarding/${kind}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${extension}`;
  await storage.upload({ key, body, contentType });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Document uploaded",
    data: { key, url: storage.publicUrl(key) },
  });
}

async function resubmitOnboarding(req, res) {
  const { userId } = req.onboarding;
  const input = req.body;

  const rider = await withTransaction(async (db) => {
    const before = await getRiderOr404(userId, db, { lock: true });
    if (before.status !== "rejected") {
      throw new ApiError(409, "Only rejected delivery partner applications can be resubmitted", [], "CONFLICT");
    }

    if (input.serviceAreaId && !(await serviceAreaRepository.findAreaById(input.serviceAreaId, db))) {
      throw new ApiError(400, "Service area not found", [{ field: "serviceAreaId", message: "Service area not found" }], "VALIDATION_ERROR");
    }

    if (input.name) {
      await authRepository.updateProfile(userId, { name: input.name }, db);
    }

    await riderRepository.update(
      before.id,
      {
        serviceAreaId: input.serviceAreaId ?? before.serviceAreaId,
        vehicleType: input.vehicleType ?? before.vehicleType,
        vehicleNumber: input.vehicleNumber !== undefined ? input.vehicleNumber : before.vehicleNumber,
        addressLine: input.addressLine !== undefined ? input.addressLine : before.addressLine,
        city: input.city !== undefined ? input.city : before.city,
        pincode: input.pincode !== undefined ? input.pincode : before.pincode,
        profilePhotoKey: input.profilePhotoKey ?? before.profilePhotoKey,
        identityDocKey: input.identityDocKey ?? before.identityDocKey,
        licenceDocKey: input.licenceDocKey ?? before.licenceDocKey,
        rcDocKey: input.rcDocKey ?? before.rcDocKey,
        bankAccountHolder: input.bankAccountHolder ?? before.bankAccountHolder,
        bankAccountNumber: input.bankAccountNumber ?? before.bankAccountNumber,
        ifscCode: input.ifscCode ?? before.ifscCode,
        bankName: input.bankName ?? before.bankName,
        status: "pending",
        rejectionReason: null,
        submittedAt: new Date(),
      },
      db
    );

    const after = await riderRepository.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: userId,
      action: "delivery_partner.resubmit",
      entityType: "delivery_partner",
      entityId: before.id,
      before: { status: before.status },
      after: { status: after.status, vehicleType: after.vehicleType },
    });
    return after;
  });

  const statusToken = signOnboardingToken(
    { phone: rider.phone, kind: "rider_status", userId: rider.id },
    { expiresIn: "7d" }
  );

  return sendSuccess(res, {
    message: "Application resubmitted. We will review it shortly.",
    data: { deliveryPartner: rider, statusToken },
  });
}

async function getOnboardingStatus(req, res) {
  const { userId, phone } = req.onboarding;
  const rider = await riderRepository.findById(userId);
  if (!rider) throw new ApiError(404, "Delivery partner application not found");

  const data = {
    status: rider.status,
    riderId: rider.id,
    name: rider.name,
    phone: rider.phone,
    serviceAreaId: rider.serviceAreaId,
    serviceAreaName: rider.serviceAreaName,
    addressLine: rider.addressLine,
    city: rider.city,
    pincode: rider.pincode,
    vehicleType: rider.vehicleType,
    vehicleNumber: rider.vehicleNumber,
    submittedAt: rider.submittedAt || rider.createdAt,
    rejectionReason: rider.rejectionReason || null,
  };
  if (rider.status === "rejected") {
    data.onboardingToken = signOnboardingToken({
      phone: phone || rider.phone,
      kind: "rider_resubmit",
      userId: rider.id,
    });
  }
  return sendSuccess(res, { message: "Application status fetched", data });
}

async function claimApprovedSession(req, res) {
  const { userId } = req.onboarding;
  const tokens = await withTransaction(async (db) => {
    const rider = await riderRepository.findById(userId, db);
    if (!rider) throw new ApiError(404, "Delivery partner application not found");
    if (rider.status !== "active") {
      throw new ApiError(409, "Your delivery partner application is not approved yet", [], "NOT_APPROVED");
    }
    const user = await authRepository.findUserById(rider.id, db);
    if (!user || user.role !== "delivery_partner" || !user.is_active) {
      throw new ApiError(403, "Your delivery partner account is not active", [], "FORBIDDEN");
    }
    const sessionTokens = await sessionService.startSession(user, "rider", req, db);
    return { user: sanitizeUser(user), ...sessionTokens };
  });

  return sendSuccess(res, { message: "Signed in", data: tokens });
}

// ---------------------------------------------------------------- rider app

/** Go online to receive deliveries, or offline. */
async function setOnline(req, res) {
  const updated = await riderRepository.setOnline(req.user.id, req.body.isOnline);
  if (!updated) throw new ApiError(409, "Your rider profile is not active");
  const rider = await riderRepository.findById(req.user.id);
  return sendSuccess(res, {
    message: req.body.isOnline ? "You are online" : "You are offline",
    data: { id: rider.id, isOnline: rider.isOnline },
  });
}

module.exports = {
  list,
  getById,
  update,
  changeStatus,
  uploadOnboardingFile,
  resubmitOnboarding,
  getOnboardingStatus,
  claimApprovedSession,
  setOnline,
};
