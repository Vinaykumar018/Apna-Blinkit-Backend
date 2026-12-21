const crypto = require("node:crypto");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const storeRepository = require("../store/store.repository");
const vendorRepository = require("../vendor/vendor.repository");
const repo = require("./vendorOperations.repository");

async function currentVendor(req, db) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id, db);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function assertMyStore(vendorId, storeId, db) {
  const store = await storeRepository.findStoreById(storeId, db);
  if (!store || store.vendorId !== vendorId) {
    throw new ApiError(404, "Store not found");
  }
  return store;
}

// ---------------------------------------------------------------- Reviews

async function listMyStoreReviews(req, res) {
  const vendor = await currentVendor(req);
  await assertMyStore(vendor.id, req.params.id);
  const { rating = null, page, pageSize } = req.validQuery;
  const [{ items, total }, summary] = await Promise.all([
    repo.listStoreReviews(req.params.id, { rating, page, pageSize }),
    repo.getStoreReviewsSummary(req.params.id),
  ]);
  return sendSuccess(res, {
    message: "Store reviews fetched",
    data: items,
    meta: { ...pageMeta({ page, pageSize }, total), ...summary },
  });
}

async function replyToReview(req, res) {
  const updated = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    const review = await repo.findReviewById(req.params.id, db);
    if (!review || review.vendorId !== vendor.id) {
      throw new ApiError(404, "Review not found");
    }
    const after = await repo.saveReviewReply(review.id, req.body.reply, req.user.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "store.review.reply",
      entityType: "store_review",
      entityId: review.id,
      before: { vendorReply: review.vendorReply },
      after: { vendorReply: after.vendorReply },
    });
    return after;
  });
  return sendSuccess(res, { message: "Reply saved", data: updated });
}

// ---------------------------------------------------------------- Support Tickets

async function listMySupportTickets(req, res) {
  const vendor = await currentVendor(req);
  const { page, pageSize } = req.validQuery;
  const { items, total } = await repo.listSupportTickets(vendor.id, { page, pageSize });
  return sendSuccess(res, {
    message: "Support requests fetched",
    data: items,
    meta: pageMeta({ page, pageSize }, total),
  });
}

async function getMySupportTicket(req, res) {
  const vendor = await currentVendor(req);
  const ticket = await repo.findSupportTicket(req.params.id);
  if (!ticket || ticket.vendorId !== vendor.id) {
    throw new ApiError(404, "Support request not found");
  }
  return sendSuccess(res, { message: "Support request fetched", data: ticket });
}

async function createMySupportTicket(req, res) {
  const input = req.body;
  const created = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    if (input.storeId) await assertMyStore(vendor.id, input.storeId, db);
    const code = `SUP-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const ticket = await repo.createSupportTicket(
      {
        ticketCode: code,
        vendorId: vendor.id,
        storeId: input.storeId || null,
        category: input.category,
        reference: input.reference || null,
        message: input.message,
        createdByUserId: req.user.id,
      },
      db
    );
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "vendor.support_ticket.create",
      entityType: "vendor_support_ticket",
      entityId: ticket.id,
      after: ticket,
    });
    return ticket;
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: "Support request submitted",
    data: created,
  });
}

async function replyToMySupportTicket(req, res) {
  const updated = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    const ticket = await repo.findSupportTicket(req.params.id, db);
    if (!ticket || ticket.vendorId !== vendor.id) {
      throw new ApiError(404, "Support request not found");
    }
    if (ticket.status === "closed") {
      throw new ApiError(409, "This support request is already closed");
    }
    return repo.addSupportReply(
      ticket.id,
      { authorUserId: req.user.id, authorRole: "vendor", message: req.body.message },
      db
    );
  });

  return sendSuccess(res, { statusCode: 201, message: "Reply added", data: updated });
}

// ---------------------------------------------------------------- Store Staff

async function listMyStoreStaff(req, res) {
  const vendor = await currentVendor(req);
  await assertMyStore(vendor.id, req.params.id);
  const items = await repo.listStoreStaff(req.params.id);
  return sendSuccess(res, { message: "Team members fetched", data: items });
}

async function addMyStoreStaff(req, res) {
  const input = req.body;
  const created = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    await assertMyStore(vendor.id, req.params.id, db);
    if (await repo.findStoreStaffByPhone(req.params.id, input.phone, db)) {
      throw new ApiError(409, "This phone number is already on your team.", [], "CONFLICT");
    }
    const staff = await repo.createStoreStaff(
      {
        vendorId: vendor.id,
        storeId: req.params.id,
        name: input.name,
        phone: input.phone,
        accessLevel: input.accessLevel,
        addedByUserId: req.user.id,
      },
      db
    );
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "store.staff.add",
      entityType: "store_staff",
      entityId: staff.id,
      after: staff,
    });
    return staff;
  });

  return sendSuccess(res, { statusCode: 201, message: "Team member added", data: created });
}

async function updateMyStoreStaff(req, res) {
  const updated = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    await assertMyStore(vendor.id, req.params.id, db);
    const before = await repo.findStoreStaffById(req.params.id, req.params.staffId, db);
    if (!before) throw new ApiError(404, "Team member not found");
    const after = await repo.updateStoreStaff(req.params.id, req.params.staffId, req.body, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "store.staff.update",
      entityType: "store_staff",
      entityId: before.id,
      before,
      after,
    });
    return after;
  });
  return sendSuccess(res, { message: "Team member updated", data: updated });
}

async function removeMyStoreStaff(req, res) {
  await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    await assertMyStore(vendor.id, req.params.id, db);
    const before = await repo.findStoreStaffById(req.params.id, req.params.staffId, db);
    if (!before) throw new ApiError(404, "Team member not found");
    await repo.deleteStoreStaff(req.params.id, req.params.staffId, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "store.staff.remove",
      entityType: "store_staff",
      entityId: before.id,
      before,
    });
  });
  return sendSuccess(res, { message: "Team member removed" });
}

module.exports = {
  listMyStoreReviews,
  replyToReview,
  listMySupportTickets,
  getMySupportTicket,
  createMySupportTicket,
  replyToMySupportTicket,
  listMyStoreStaff,
  addMyStoreStaff,
  updateMyStoreStaff,
  removeMyStoreStaff,
};
