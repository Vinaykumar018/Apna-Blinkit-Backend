const express = require("express");
const controller = require("./finance.controller");
const { body, query, pagination } = require("../../utils/schema");

const IFSC = {
  pattern: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  patternMessage: "ifscCode must be a valid 11-character IFSC code",
};

const BANK_ACCOUNT = {
  pattern: /^\d{9,18}$/,
  patternMessage: "accountNumber must contain 9 to 18 digits",
};

const bankRouter = express.Router();
bankRouter.get("/", controller.getMyBankAccount);
bankRouter.put(
  "/",
  body({
    holderName: { type: "string", required: true, min: 1, max: 120 },
    bankName: { type: "string", required: true, min: 1, max: 120 },
    accountNumber: { type: "string", nullable: true, ...BANK_ACCOUNT },
    ifscCode: { type: "string", required: true, uppercase: true, ...IFSC },
  }),
  controller.updateMyBankAccount
);

const earningsRouter = express.Router();
earningsRouter.get(
  "/",
  query({
    storeId: { type: "uuid" },
    period: { type: "enum", values: ["today", "week", "month"], default: "today" },
  }),
  controller.getMyEarnings
);

const transactionsRouter = express.Router();
transactionsRouter.get(
  "/",
  query({
    storeId: { type: "uuid" },
    status: { type: "enum", values: ["completed", "pending", "failed"] },
    ...pagination,
  }),
  controller.listMyTransactions
);

const settlementsRouter = express.Router();
settlementsRouter.get("/", query({ ...pagination }), controller.listMySettlements);
settlementsRouter.post(
  "/",
  body({
    storeId: { type: "uuid", nullable: true },
    amountPaise: { type: "number", integer: true, min: 1, max: 100000000, nullable: true },
  }),
  controller.requestMySettlement
);

module.exports = {
  bankRouter,
  earningsRouter,
  transactionsRouter,
  settlementsRouter,
};
