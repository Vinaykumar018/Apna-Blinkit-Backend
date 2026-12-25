const crypto = require("node:crypto");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const storage = require("../../services/storage");
const auditRepository = require("../audit/audit.repository");
const authRepository = require("../auth/auth.repository");
const riderRepository = require("./rider.repository");
const opsRepository = require("./riderOps.repository");

async function activeRider(req, db, opts) {
  const rider = await riderRepository.findById(req.user.id, db, opts);
  if (!rider || rider.status !== "active") {
    throw new ApiError(403, "Your delivery partner account is not active", [], "FORBIDDEN");
  }
  return rider;
}

function formatBankAccount(rider) {
  const acc = rider.bankAccountNumber || null;
  const last4 = acc ? acc.slice(-4) : null;
  return {
    holderName: rider.bankAccountHolder || rider.name || null,
    bankName: rider.bankName || null,
    accountNumberMasked: last4 ? `**** **** ${last4}` : null,
    last4,
    ifscCode: rider.ifscCode || null,
    verified: Boolean(rider.bankVerified && acc && rider.ifscCode),
  };
}

function formatDocuments(rider) {
  const urlOrNull = (key) => (key ? storage.publicUrl(key) : null);
  return {
    verificationStatus: rider.status,
    profilePhotoKey: rider.profilePhotoKey || null,
    profilePhotoUrl: urlOrNull(rider.profilePhotoKey),
    identityDocKey: rider.identityDocKey || null,
    identityDocUrl: urlOrNull(rider.identityDocKey),
    licenceDocKey: rider.licenceDocKey || null,
    licenceDocUrl: urlOrNull(rider.licenceDocKey),
    rcDocKey: rider.rcDocKey || null,
    rcDocUrl: urlOrNull(rider.rcDocKey),
  };
}

// ---------------------------------------------------------------- profile, vehicle & docs

async function updateMyProfile(req, res) {
  const { name, email, addressLine, city, pincode, profilePhotoKey } = req.body;
  const updated = await withTransaction(async (db) => {
    const before = await activeRider(req, db, { lock: true });
    if (email) {
      const existing = await authRepository.findUserByEmail(email, db);
      if (existing && existing.id !== req.user.id) {
        throw new ApiError(
          409,
          "This email is already registered",
          [{ field: "email", message: "This email is already registered" }],
          "CONFLICT"
        );
      }
    }
    if (name !== undefined || email !== undefined) {
      await authRepository.updateProfile(req.user.id, { name, email }, db);
    }
    await riderRepository.update(
      before.id,
      { addressLine, city, pincode, profilePhotoKey },
      db
    );
    const after = await riderRepository.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.profile.update",
      entityType: "delivery_partner",
      entityId: before.id,
      before: { name: before.name, addressLine: before.addressLine, city: before.city },
      after: { name: after.name, addressLine: after.addressLine, city: after.city },
    });
    return after;
  });
  return sendSuccess(res, { message: "Profile updated", data: updated });
}

async function getMyVehicle(req, res) {
  const rider = await activeRider(req);
  return sendSuccess(res, {
    message: "Vehicle details fetched",
    data: {
      vehicleType: rider.vehicleType,
      vehicleNumber: rider.vehicleNumber,
      vehicleModel: rider.vehicleModel || null,
      vehicleColor: rider.vehicleColor || null,
      serviceAreaId: rider.serviceAreaId,
      serviceAreaName: rider.serviceAreaName,
    },
  });
}

async function updateMyVehicle(req, res) {
  const { vehicleType, vehicleNumber, vehicleModel, vehicleColor } = req.body;
  const updated = await withTransaction(async (db) => {
    const before = await activeRider(req, db, { lock: true });
    await riderRepository.update(
      before.id,
      { vehicleType, vehicleNumber, vehicleModel, vehicleColor },
      db
    );
    const after = await riderRepository.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.vehicle.update",
      entityType: "delivery_partner",
      entityId: before.id,
      before: {
        vehicleType: before.vehicleType,
        vehicleNumber: before.vehicleNumber,
        vehicleModel: before.vehicleModel,
        vehicleColor: before.vehicleColor,
      },
      after: {
        vehicleType: after.vehicleType,
        vehicleNumber: after.vehicleNumber,
        vehicleModel: after.vehicleModel,
        vehicleColor: after.vehicleColor,
      },
    });
    return {
      vehicleType: after.vehicleType,
      vehicleNumber: after.vehicleNumber,
      vehicleModel: after.vehicleModel || null,
      vehicleColor: after.vehicleColor || null,
      serviceAreaId: after.serviceAreaId,
      serviceAreaName: after.serviceAreaName,
    };
  });
  return sendSuccess(res, { message: "Vehicle details updated", data: updated });
}

async function getMyDocuments(req, res) {
  const rider = await activeRider(req);
  return sendSuccess(res, {
    message: "Documents fetched",
    data: formatDocuments(rider),
  });
}

async function uploadMyDocument(req, res) {
  const { extension, contentType, body } = req.onboardingFile;
  const kind = req.validQuery.kind || "identity";
  const keyFieldMap = {
    profile_photo: "profilePhotoKey",
    identity: "identityDocKey",
    licence: "licenceDocKey",
    rc: "rcDocKey",
  };
  const columnField = keyFieldMap[kind];
  const key = `rider-docs/${req.user.id}/${kind}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${extension}`;

  await storage.upload({ key, body, contentType });
  const updated = await withTransaction(async (db) => {
    const rider = await activeRider(req, db, { lock: true });
    await riderRepository.update(rider.id, { [columnField]: key }, db);
    const after = await riderRepository.findById(rider.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.document.upload",
      entityType: "delivery_partner",
      entityId: rider.id,
      after: { kind, key },
    });
    return after;
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: "Document uploaded",
    data: { kind, key, url: storage.publicUrl(key), documents: formatDocuments(updated) },
  });
}

// ---------------------------------------------------------------- finance, cod & settlements

async function getMyEarnings(req, res) {
  await activeRider(req);
  const { period = "today" } = req.validQuery;
  const data = await opsRepository.getFinanceSummary(req.user.id, period);
  return sendSuccess(res, { message: "Earnings fetched", data });
}

async function listMyTransactions(req, res) {
  await activeRider(req);
  const { type = "all", page, pageSize } = req.validQuery;
  const { items, total } = await opsRepository.listTransactions(req.user.id, {
    type,
    page,
    pageSize,
  });
  return sendSuccess(res, {
    message: "Transactions fetched",
    data: items,
    meta: pageMeta({ page, pageSize }, total),
  });
}

async function getMyCodSummary(req, res) {
  await activeRider(req);
  const { page, pageSize } = req.validQuery;
  const [summary, deposits] = await Promise.all([
    opsRepository.getFinanceSummary(req.user.id, "all"),
    opsRepository.listCodDeposits(req.user.id, { page, pageSize }),
  ]);
  return sendSuccess(res, {
    message: "COD summary fetched",
    data: {
      codCollectedPaise: summary.codCollectedPaise,
      codDepositedPaise: summary.codDepositedPaise,
      pendingCodPaise: summary.pendingCodPaise,
      deposits: deposits.items,
    },
    meta: pageMeta({ page, pageSize }, deposits.total),
  });
}

async function depositMyCod(req, res) {
  const { amountPaise: requestedPaise = null, note = null } = req.body;
  const result = await withTransaction(async (db) => {
    const rider = await activeRider(req, db, { lock: true });
    const summary = await opsRepository.getFinanceSummary(rider.id, "all", db);
    const amountPaise = requestedPaise ?? summary.pendingCodPaise;
    if (!amountPaise || amountPaise <= 0) {
      throw new ApiError(409, "No pending COD cash to deposit", [], "NO_PENDING_COD");
    }
    if (amountPaise > summary.pendingCodPaise) {
      throw new ApiError(409, "Deposit amount exceeds pending COD balance", [], "EXCEEDS_PENDING_COD");
    }
    const depositCode = `COD${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;
    const deposit = await opsRepository.createCodDeposit(
      { depositCode, riderId: rider.id, amountPaise, note },
      db
    );
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.cod.deposit",
      entityType: "rider_cod_deposit",
      entityId: deposit.id,
      after: { depositCode, amountPaise },
    });
    const updatedSummary = await opsRepository.getFinanceSummary(rider.id, "all", db);
    return { deposit, summary: updatedSummary };
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: "COD deposit recorded",
    data: result,
  });
}

async function getMyBankAccount(req, res) {
  const rider = await activeRider(req);
  return sendSuccess(res, {
    message: "Bank account fetched",
    data: formatBankAccount(rider),
  });
}

async function updateMyBankAccount(req, res) {
  const { holderName, bankName, accountNumber, ifscCode } = req.body;
  const updated = await withTransaction(async (db) => {
    const before = await activeRider(req, db, { lock: true });
    if (!before.bankAccountNumber && !accountNumber) {
      throw new ApiError(
        400,
        "Account number is required",
        [{ field: "accountNumber", message: "accountNumber is required" }],
        "VALIDATION_ERROR"
      );
    }
    await riderRepository.update(
      before.id,
      {
        bankAccountHolder: holderName,
        bankName,
        ...(accountNumber ? { bankAccountNumber: accountNumber } : {}),
        ifscCode,
        bankVerified: true,
      },
      db
    );
    const after = await riderRepository.findById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.bank_account.update",
      entityType: "delivery_partner",
      entityId: before.id,
      after: { bankName, ifscCode },
    });
    return formatBankAccount(after);
  });
  return sendSuccess(res, { message: "Bank account saved", data: updated });
}

async function listMySettlements(req, res) {
  await activeRider(req);
  const { page, pageSize } = req.validQuery;
  const [{ items, total }, summary] = await Promise.all([
    opsRepository.listSettlements(req.user.id, { page, pageSize }),
    opsRepository.getFinanceSummary(req.user.id, "all"),
  ]);
  return sendSuccess(res, {
    message: "Settlements fetched",
    data: items,
    meta: {
      ...pageMeta({ page, pageSize }, total),
      availableForSettlementPaise: summary.availableForSettlementPaise,
      totalSettledPaise: summary.totalSettledPaise,
      pendingSettlementPaise: summary.pendingSettlementPaise,
    },
  });
}

async function requestMySettlement(req, res) {
  const { amountPaise: requestedPaise = null } = req.body;
  const result = await withTransaction(async (db) => {
    const rider = await activeRider(req, db, { lock: true });
    if (!rider.bankAccountNumber || !rider.ifscCode) {
      throw new ApiError(409, "Add your bank account before requesting a payout", [], "NOT_READY");
    }
    const summary = await opsRepository.getFinanceSummary(rider.id, "all", db);
    const amountPaise = requestedPaise ?? summary.availableForSettlementPaise;
    if (!amountPaise || amountPaise <= 0) {
      throw new ApiError(409, "No available balance for payout", [], "NO_AVAILABLE_BALANCE");
    }
    if (amountPaise > summary.availableForSettlementPaise) {
      throw new ApiError(409, "Payout amount exceeds available balance", [], "EXCEEDS_AVAILABLE_BALANCE");
    }
    const settlementCode = `RSET${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;
    const settlement = await opsRepository.createSettlement(
      {
        settlementCode,
        riderId: rider.id,
        amountPaise,
        bankAccountLast4: rider.bankAccountNumber.slice(-4),
        ifscCode: rider.ifscCode,
        bankName: rider.bankName || null,
        holderName: rider.bankAccountHolder || rider.name,
      },
      db
    );
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.settlement.request",
      entityType: "rider_settlement",
      entityId: settlement.id,
      after: { settlementCode, amountPaise },
    });
    const updatedSummary = await opsRepository.getFinanceSummary(rider.id, "all", db);
    return { settlement, summary: updatedSummary };
  });
  return sendSuccess(res, { statusCode: 201, message: "Payout requested", data: result });
}

// ---------------------------------------------------------------- support tickets

async function listMySupportTickets(req, res) {
  await activeRider(req);
  const { items, total } = await opsRepository.listSupportTickets(req.user.id, req.validQuery);
  return sendSuccess(res, {
    message: "Support tickets fetched",
    data: items,
    meta: pageMeta(req.validQuery, total),
  });
}

async function createMySupportTicket(req, res) {
  const { category, reference = null, message } = req.body;
  const ticket = await withTransaction(async (db) => {
    await activeRider(req, db);
    const ticketCode = `RSUP${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;
    const created = await opsRepository.createSupportTicket(
      { ticketCode, riderId: req.user.id, category, referenceText: reference, message },
      db
    );
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "delivery_partner.support_ticket.create",
      entityType: "rider_support_ticket",
      entityId: created.id,
      after: { ticketCode, category },
    });
    return created;
  });
  return sendSuccess(res, { statusCode: 201, message: "Support request submitted", data: ticket });
}

async function getMySupportTicket(req, res) {
  await activeRider(req);
  const ticket = await opsRepository.findSupportTicket(req.params.id, req.user.id);
  if (!ticket) throw new ApiError(404, "Support ticket not found");
  return sendSuccess(res, { message: "Support ticket fetched", data: ticket });
}

async function replyToMySupportTicket(req, res) {
  const result = await withTransaction(async (db) => {
    await activeRider(req, db);
    const ticket = await opsRepository.findSupportTicket(req.params.id, req.user.id, db);
    if (!ticket) throw new ApiError(404, "Support ticket not found");
    const reply = await opsRepository.addSupportReply(
      { ticketId: ticket.id, authorUserId: req.user.id, authorRole: "rider", message: req.body.message },
      db
    );
    return { reply, ticket: await opsRepository.findSupportTicket(ticket.id, req.user.id, db) };
  });
  return sendSuccess(res, { statusCode: 201, message: "Reply posted", data: result });
}

module.exports = {
  updateMyProfile,
  getMyVehicle,
  updateMyVehicle,
  getMyDocuments,
  uploadMyDocument,
  getMyEarnings,
  listMyTransactions,
  getMyCodSummary,
  depositMyCod,
  getMyBankAccount,
  updateMyBankAccount,
  listMySettlements,
  requestMySettlement,
  listMySupportTickets,
  createMySupportTicket,
  getMySupportTicket,
  replyToMySupportTicket,
};
