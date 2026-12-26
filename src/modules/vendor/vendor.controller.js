const crypto = require("node:crypto");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const { signOnboardingToken } = require("../../utils/jwt");
const storage = require("../../services/storage");
const auditRepository = require("../audit/audit.repository");
const authRepository = require("../auth/auth.repository");
const sessionService = require("../auth/session.service");
const { sanitizeUser } = require("../auth/auth.modal");
const storeRepository = require("../store/store.repository");
const vendorRepository = require("./vendor.repository");
const { assertApprovalChange } = require("../../utils/approval");

async function getVendorOr404(id, db, options) {
  const vendor = await vendorRepository.findVendorById(id, db, options);
  if (!vendor) throw new ApiError(404, "Vendor not found");
  return vendor;
}

/** A vendor can only be linked to a sign-in account that has the vendor role. */
async function assertVendorAccount(userId, db) {
  if (!userId) return;
  const user = await authRepository.findUserById(userId, db);
  if (!user || user.role !== "vendor") {
    throw new ApiError(400, "userId must belong to an account registered as a vendor", [
      { field: "userId", message: "userId must belong to an account registered as a vendor" },
    ], "VALIDATION_ERROR");
  }
}

async function list(req, res) {
  const { items, total } = await vendorRepository.listVendors(req.validQuery);
  return sendSuccess(res, { message: "Vendors fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  const vendor = await getVendorOr404(req.params.id);
  const { items: stores } = await storeRepository.listStores({ vendorId: vendor.id, page: 1, pageSize: 100 });
  // Onboarding documents, as links staff can open to check them.
  const documents = [
    ...(vendor.storePhotoKeys || []).map((key) => ({ kind: "store_photo", key })),
    { kind: "aadhaar", key: vendor.aadhaarDocKey },
    { kind: "business_proof", key: vendor.businessProofKey },
  ]
    .filter((doc) => doc.key)
    .map((doc) => ({ ...doc, url: storage.publicUrl(doc.key) }));
  return sendSuccess(res, { message: "Vendor fetched", data: { ...vendor, stores, documents } });
}

async function create(req, res) {
  const vendor = await withTransaction(async (db) => {
    await assertVendorAccount(req.body.userId, db);
    const id = await vendorRepository.createVendor(req.body, db);
    const created = await vendorRepository.findVendorById(id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "vendor.create",
      entityType: "vendor",
      entityId: id,
      after: created,
    });
    return created;
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Vendor created. Approve it once onboarding checks are done.",
    data: vendor,
  });
}

async function update(req, res) {
  const vendor = await withTransaction(async (db) => {
    const before = await getVendorOr404(req.params.id, db, { lock: true });
    await assertVendorAccount(req.body.userId, db);
    await vendorRepository.updateVendor(before.id, req.body, db);
    const after = await vendorRepository.findVendorById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "vendor.update",
      entityType: "vendor",
      entityId: before.id,
      before,
      after,
    });
    return after;
  });
  return sendSuccess(res, { message: "Vendor updated", data: vendor });
}

/**
 * Approve, reject, suspend or reinstate a vendor (docs: partner onboarding,
 * "Activate only after admin approval"). The linked sign-in account follows the
 * vendor: on when active, off (and signed out everywhere) otherwise.
 * Suspension also stops its stores taking orders.
 */
async function changeStatus(req, res) {
  const { status, reason = null } = req.body;
  const vendor = await withTransaction(async (db) => {
    const before = await getVendorOr404(req.params.id, db, { lock: true });

    assertApprovalChange("vendor", before.status, status, reason);

    await vendorRepository.updateVendor(
      before.id,
      { status, rejectionReason: status === "rejected" ? reason : null },
      db
    );
    if (before.userId) {
      await authRepository.setUserActive(before.userId, status === "active", db);
    }
    if (status !== "active") {
      await vendorRepository.stopVendorStoresAccepting(before.id, db);
    }

    const after = await vendorRepository.findVendorById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: `vendor.status.${status}`,
      entityType: "vendor",
      entityId: before.id,
      before: { status: before.status },
      after: { status, reason },
    });
    return after;
  });
  return sendSuccess(res, { message: `Vendor is now ${status}`, data: vendor });
}

async function uploadOnboardingFile(req, res) {
  const { extension, contentType, body } = req.onboardingFile;
  const kind = req.query.kind || "document";
  const key = `vendor-onboarding/${kind}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${extension}`;
  await storage.upload({ key, body, contentType });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Document uploaded",
    data: { key, url: storage.publicUrl(key) },
  });
}

async function resubmitOnboarding(req, res) {
  const { vendorId, userId } = req.onboarding;
  const input = req.body;

  const vendor = await withTransaction(async (db) => {
    const before = await getVendorOr404(vendorId, db, { lock: true });
    if (before.status !== "rejected") {
      throw new ApiError(409, "Only rejected vendor applications can be resubmitted", [], "CONFLICT");
    }

    if (input.name) {
      await authRepository.updateProfile(userId, { name: input.name }, db);
    }

    await vendorRepository.updateVendor(
      before.id,
      {
        ownerName: input.name ?? before.ownerName,
        businessName: input.businessName ?? before.businessName,
        categoryName: input.categoryName ?? before.categoryName,
        addressLine: input.addressLine ?? before.addressLine,
        locationCoords: input.locationCoords !== undefined ? input.locationCoords : before.locationCoords,
        storePhotoKeys: input.storePhotoKeys ?? before.storePhotoKeys,
        aadhaarDocKey: input.aadhaarDocKey ?? before.aadhaarDocKey,
        businessProofKey: input.businessProofDocKey ?? before.businessProofKey,
        bankAccountNumber: input.bankAccountNumber ?? before.bankAccountNumber,
        ifscCode: input.ifscCode ?? before.ifscCode,
        gstin: input.gstin !== undefined ? input.gstin : before.gstin,
        status: "pending",
        rejectionReason: null,
        submittedAt: new Date(),
      },
      db
    );

    const after = await vendorRepository.findVendorById(before.id, db);
    await auditRepository.record(db, {
      actorId: userId,
      action: "vendor.resubmit",
      entityType: "vendor",
      entityId: before.id,
      before: { status: before.status },
      after: { status: after.status, businessName: after.businessName },
    });
    return after;
  });

  const statusToken = signOnboardingToken(
    { phone: vendor.phone, kind: "vendor_status", userId, vendorId: vendor.id },
    { expiresIn: "7d" }
  );

  return sendSuccess(res, {
    message: "Application resubmitted. We will review it shortly.",
    data: { vendor, statusToken },
  });
}

async function getOnboardingStatus(req, res) {
  const { vendorId, userId, phone } = req.onboarding;
  const vendor = vendorId
    ? await vendorRepository.findVendorById(vendorId)
    : userId
      ? await vendorRepository.findVendorByUserId(userId)
      : null;
  if (!vendor) throw new ApiError(404, "Vendor application not found");

  const data = {
    status: vendor.status,
    vendorId: vendor.id,
    businessName: vendor.businessName,
    ownerName: vendor.ownerName,
    categoryName: vendor.categoryName,
    addressLine: vendor.addressLine,
    locationCoords: vendor.locationCoords,
    submittedAt: vendor.submittedAt || vendor.createdAt,
    rejectionReason: vendor.rejectionReason || null,
    storeCount: vendor.storeCount ?? 0,
  };
  if (vendor.status === "rejected") {
    data.onboardingToken = signOnboardingToken({
      phone,
      kind: "vendor_resubmit",
      userId: vendor.userId,
      vendorId: vendor.id,
    });
  }
  return sendSuccess(res, { message: "Application status fetched", data });
}

async function claimApprovedSession(req, res) {
  const { vendorId, userId } = req.onboarding;
  const tokens = await withTransaction(async (db) => {
    const vendor = vendorId
      ? await vendorRepository.findVendorById(vendorId, db)
      : userId
        ? await vendorRepository.findVendorByUserId(userId, db)
        : null;
    if (!vendor) throw new ApiError(404, "Vendor application not found");
    if (vendor.status !== "active") {
      throw new ApiError(409, "Your vendor application is not approved yet", [], "NOT_APPROVED");
    }
    const user = await authRepository.findUserById(vendor.userId, db);
    if (!user || user.role !== "vendor" || !user.is_active) {
      throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
    }
    const sessionTokens = await sessionService.startSession(user, "vendor", req, db);
    return { user: sanitizeUser(user), ...sessionTokens };
  });

  return sendSuccess(res, { message: "Signed in", data: tokens });
}

module.exports = {
  list,
  getById,
  create,
  update,
  changeStatus,
  uploadOnboardingFile,
  resubmitOnboarding,
  getOnboardingStatus,
  claimApprovedSession,
};
