const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const { assertApprovalChange } = require("../../utils/approval");
const auditRepository = require("../audit/audit.repository");
const authRepository = require("../auth/auth.repository");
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
  return sendSuccess(res, { message: "Delivery partner fetched", data: rider });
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
    await riderRepository.setStatus(before.id, status, db);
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

module.exports = { list, getById, update, changeStatus, setOnline };
