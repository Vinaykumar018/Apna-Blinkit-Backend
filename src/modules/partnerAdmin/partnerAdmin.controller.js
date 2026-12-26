const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const repo = require("./partnerAdmin.repository");

const listed = (res, message, query, { items, total }) =>
  sendSuccess(res, { message, data: items, meta: pageMeta(query, total) });

// ---------------------------------------------------------------- Support requests

async function listSupportTickets(req, res) {
  return listed(res, "Support requests fetched", req.validQuery, await repo.listSupportTickets(req.validQuery));
}

/** Routes are mounted once per party: /admin/support-tickets/vendor/:id and /rider/:id. */
function supportTicketHandlers(party) {
  async function ticketOr404(id, db) {
    const ticket = await repo.findSupportTicket(party, id, db);
    if (!ticket) throw new ApiError(404, "Support request not found");
    return ticket;
  }

  return {
    async get(req, res) {
      return sendSuccess(res, { message: "Support request fetched", data: await ticketOr404(req.params.id) });
    },

    async reply(req, res) {
      const ticket = await withTransaction(async (db) => {
        const before = await ticketOr404(req.params.id, db);
        if (before.status === "closed") throw new ApiError(409, "This support request is already closed");
        await repo.addSupportReply(party, before.id, { authorUserId: req.user.id, message: req.body.message }, db);
        // Answering an open request means support is now working on it.
        if (before.status === "open") await repo.setSupportTicketStatus(party, before.id, "in_progress", db);
        const after = await ticketOr404(before.id, db);
        await auditRepository.record(db, {
          actorId: req.user.id,
          action: `${party}.support_ticket.reply`,
          entityType: `${party}_support_ticket`,
          entityId: before.id,
          before: { status: before.status },
          after: { status: after.status, reply: req.body.message },
        });
        return after;
      });
      return sendSuccess(res, { statusCode: 201, message: "Reply sent", data: ticket });
    },

    async setStatus(req, res) {
      const ticket = await withTransaction(async (db) => {
        const before = await ticketOr404(req.params.id, db);
        await repo.setSupportTicketStatus(party, before.id, req.body.status, db);
        const after = await ticketOr404(before.id, db);
        await auditRepository.record(db, {
          actorId: req.user.id,
          action: `${party}.support_ticket.status`,
          entityType: `${party}_support_ticket`,
          entityId: before.id,
          before: { status: before.status },
          after: { status: after.status },
        });
        return after;
      });
      return sendSuccess(res, { message: "Support request updated", data: ticket });
    },
  };
}

// ---------------------------------------------------------------- Product requests

async function listProductRequests(req, res) {
  return listed(res, "Product requests fetched", req.validQuery, await repo.listProductRequests(req.validQuery));
}

async function reviewProductRequest(req, res) {
  const { status, adminNote = null } = req.body;
  if (status === "rejected" && !adminNote) {
    throw new ApiError(400, "Tell the vendor why the request was rejected", [
      { field: "adminNote", message: "adminNote is required when rejecting" },
    ]);
  }
  const updated = await withTransaction(async (db) => {
    const before = await repo.findProductRequest(req.params.id, db);
    if (!before) throw new ApiError(404, "Product request not found");
    if (before.status !== "pending") throw new ApiError(409, "This product request has already been reviewed");
    const after = await repo.reviewProductRequest(before.id, { status, adminNote }, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "vendor.product_request.review",
      entityType: "vendor_product_request",
      entityId: before.id,
      before: { status: before.status },
      after: { status: after.status, adminNote },
    });
    return after;
  });
  return sendSuccess(res, {
    message: status === "approved" ? "Product request approved" : "Product request rejected",
    data: updated,
  });
}

// ---------------------------------------------------------------- Payout requests

async function listPayouts(req, res) {
  return listed(res, "Payout requests fetched", req.validQuery, await repo.listPayouts(req.validQuery));
}

/**
 * Records the result of a bank transfer staff made outside the system.
 * It does not move money or decide amounts (D-012, D-015 and D-016 are open).
 */
function closePayout(party) {
  return async (req, res) => {
    const { status, reason = null } = req.body;
    if (status === "failed" && !reason) {
      throw new ApiError(400, "Write why the payout failed", [
        { field: "reason", message: "reason is required when a payout fails" },
      ]);
    }
    const payout = await withTransaction(async (db) => {
      const locked = await repo.lockPayout(party, req.params.id, db);
      if (!locked) throw new ApiError(404, "Payout request not found");
      if (locked.status !== "processing") throw new ApiError(409, "This payout request is already closed");
      // For a paid request, `reason` is an optional bank reference kept in the audit entry.
      const failureReason = status === "failed" ? reason : null;
      const after = await repo.closePayout(party, locked.id, { status, failureReason }, db);
      await auditRepository.record(db, {
        actorId: req.user.id,
        action: `${party}.settlement.${status}`,
        entityType: `${party}_settlement`,
        entityId: locked.id,
        before: { status: locked.status },
        after: { status, reason, amountPaise: after.amountPaise },
      });
      return after;
    });
    return sendSuccess(res, {
      message: status === "completed" ? "Payout marked as paid" : "Payout marked as failed",
      data: payout,
    });
  };
}

// ---------------------------------------------------------------- COD deposits

async function listCodDeposits(req, res) {
  return listed(res, "COD deposits fetched", req.validQuery, await repo.listCodDeposits(req.validQuery));
}

async function verifyCodDeposit(req, res) {
  const deposit = await withTransaction(async (db) => {
    const before = await repo.findCodDeposit(req.params.id, db);
    if (!before) throw new ApiError(404, "COD deposit not found");
    if (!(await repo.verifyCodDeposit(before.id, db))) {
      throw new ApiError(409, "This COD deposit is already verified");
    }
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "rider.cod_deposit.verify",
      entityType: "rider_cod_deposit",
      entityId: before.id,
      before: { status: before.status },
      after: { status: "verified", amountPaise: before.amountPaise, note: req.body.note ?? null },
    });
    return repo.findCodDeposit(before.id, db);
  });
  return sendSuccess(res, { message: "COD deposit verified", data: deposit });
}

// ---------------------------------------------------------------- Reviews

async function listReviews(req, res) {
  return listed(res, "Store reviews fetched", req.validQuery, await repo.listReviews(req.validQuery));
}

module.exports = {
  listSupportTickets,
  supportTicketHandlers,
  listProductRequests,
  reviewProductRequest,
  listPayouts,
  closePayout,
  listCodDeposits,
  verifyCodDeposit,
  listReviews,
};
