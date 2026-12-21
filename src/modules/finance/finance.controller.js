const crypto = require("node:crypto");
const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const storeRepository = require("../store/store.repository");
const vendorRepository = require("../vendor/vendor.repository");
const financeRepository = require("./finance.repository");

async function currentVendor(req, db) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id, db);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function assertOptionalMyStore(vendorId, storeId, db) {
  if (!storeId) return null;
  const store = await storeRepository.findStoreById(storeId, db);
  if (!store || store.vendorId !== vendorId) {
    throw new ApiError(404, "Store not found");
  }
  return store;
}

async function getMyBankAccount(req, res) {
  const vendor = await currentVendor(req);
  const account = await financeRepository.getBankAccount(vendor.id);
  return sendSuccess(res, { message: "Bank account fetched", data: account });
}

async function updateMyBankAccount(req, res) {
  const input = req.body;
  const account = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    const locked = await vendorRepository.findVendorById(vendor.id, db, { lock: true });
    if (!locked.bankAccountNumber && !input.accountNumber) {
      throw new ApiError(
        400,
        "Account number is required",
        [{ field: "accountNumber", message: "accountNumber is required" }],
        "VALIDATION_ERROR"
      );
    }
    const before = await financeRepository.getBankAccount(vendor.id, db);
    const after = await financeRepository.updateBankAccount(
      vendor.id,
      {
        holderName: input.holderName,
        bankName: input.bankName,
        accountNumber: input.accountNumber,
        ifscCode: input.ifscCode,
        verified: true,
      },
      db
    );
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "vendor.bank_account.update",
      entityType: "vendor",
      entityId: vendor.id,
      before: { last4: before?.last4, ifscCode: before?.ifscCode, bankName: before?.bankName },
      after: { last4: after?.last4, ifscCode: after?.ifscCode, bankName: after?.bankName },
    });
    return after;
  });

  return sendSuccess(res, { message: "Bank details saved and verified", data: account });
}

async function getMyEarnings(req, res) {
  const vendor = await currentVendor(req);
  const { storeId = null, period = "today" } = req.validQuery;
  await assertOptionalMyStore(vendor.id, storeId);
  const data = await financeRepository.getVendorFinanceTotals(vendor.id, { storeId, period });
  return sendSuccess(res, { message: "Earnings fetched", data });
}

async function listMyTransactions(req, res) {
  const vendor = await currentVendor(req);
  const { storeId = null, status = null, page, pageSize } = req.validQuery;
  await assertOptionalMyStore(vendor.id, storeId);
  const { items, total } = await financeRepository.listTransactions(vendor.id, {
    storeId,
    status,
    page,
    pageSize,
  });
  return sendSuccess(res, {
    message: "Transactions fetched",
    data: items,
    meta: pageMeta({ page, pageSize }, total),
  });
}

async function listMySettlements(req, res) {
  const vendor = await currentVendor(req);
  const { page, pageSize } = req.validQuery;
  const [{ items, total }, totals] = await Promise.all([
    financeRepository.listSettlements(vendor.id, { page, pageSize }),
    financeRepository.getVendorFinanceTotals(vendor.id),
  ]);
  return sendSuccess(res, {
    message: "Settlements fetched",
    data: items,
    meta: {
      ...pageMeta({ page, pageSize }, total),
      availableForSettlementPaise: totals.availableForSettlementPaise,
      totalSettledPaise: totals.totalSettledPaise,
      pendingSettlementPaise: totals.pendingSettlementPaise,
    },
  });
}

async function requestMySettlement(req, res) {
  const { storeId = null, amountPaise: requestedPaise = null } = req.body;
  const result = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    const locked = await vendorRepository.findVendorById(vendor.id, db, { lock: true });
    await assertOptionalMyStore(vendor.id, storeId, db);

    const bank = await financeRepository.getBankAccount(vendor.id, db);
    if (!bank?.hasAccount || !bank.verified) {
      throw new ApiError(
        409,
        "Verify your bank account before requesting a payout.",
        [],
        "BANK_ACCOUNT_REQUIRED"
      );
    }

    const totals = await financeRepository.getVendorFinanceTotals(vendor.id, {}, db);
    const available = totals.availableForSettlementPaise;
    if (available <= 0) {
      throw new ApiError(409, "There is no balance available for payout yet.", [], "NO_AVAILABLE_BALANCE");
    }

    const payoutPaise = requestedPaise ?? available;
    if (payoutPaise > available) {
      throw new ApiError(
        409,
        "Requested payout exceeds your available settlement balance.",
        [],
        "INSUFFICIENT_BALANCE"
      );
    }

    const code = `ST-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const settlement = await financeRepository.createSettlement(
      {
        settlementCode: code,
        vendorId: vendor.id,
        storeId,
        amountPaise: payoutPaise,
        bankAccountLast4: bank.last4 || locked.bankAccountNumber.slice(-4),
        ifscCode: bank.ifscCode,
        bankName: bank.bankName || null,
        holderName: bank.holderName || null,
        requestedByUserId: req.user.id,
      },
      db
    );

    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "vendor.settlement.request",
      entityType: "vendor_settlement",
      entityId: settlement.id,
      after: settlement,
    });

    return {
      settlement,
      availableForSettlementPaise: Math.max(0, available - payoutPaise),
    };
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: "Payout request submitted. Your settlement is processing.",
    data: result,
  });
}

module.exports = {
  getMyBankAccount,
  updateMyBankAccount,
  getMyEarnings,
  listMyTransactions,
  listMySettlements,
  requestMySettlement,
};
