const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const authRepository = require("../auth/auth.repository");
const storeRepository = require("../store/store.repository");
const vendorRepository = require("./vendor.repository");
const { VENDOR_STATUS_TRANSITIONS, STATUSES_NEEDING_REASON } = require("./vendor.modal");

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
  return sendSuccess(res, { message: "Vendor fetched", data: { ...vendor, stores } });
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
 * vendor: on when active, off otherwise. Suspension also stops its stores
 * taking orders.
 */
async function changeStatus(req, res) {
  const { status, reason = null } = req.body;
  const vendor = await withTransaction(async (db) => {
    const before = await getVendorOr404(req.params.id, db, { lock: true });

    if (before.status === status) {
      throw new ApiError(409, `Vendor is already ${status}`);
    }
    if (!VENDOR_STATUS_TRANSITIONS[before.status].includes(status)) {
      throw new ApiError(409, `A ${before.status} vendor cannot be changed to ${status}`);
    }
    if (STATUSES_NEEDING_REASON.includes(status) && !reason) {
      throw new ApiError(400, `A reason is required to mark a vendor ${status}`, [
        { field: "reason", message: "reason is required" },
      ], "VALIDATION_ERROR");
    }

    await vendorRepository.updateVendor(before.id, { status }, db);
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

module.exports = { list, getById, create, update, changeStatus };
