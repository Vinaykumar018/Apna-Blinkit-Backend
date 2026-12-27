// Super Admin routes for vendor and rider self-service requests.
// Mounted under /api/v1/admin/... behind superAdminOnly in modules/index.js.
const express = require("express");
const controller = require("./partnerAdmin.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");

const PARTIES = ["vendor", "rider"];
const TICKET_STATUSES = ["open", "in_progress", "resolved", "closed"];
const search = { type: "string", max: 100 };

// /admin/support-tickets
const supportRouter = express.Router();
supportRouter.get(
  "/",
  query({
    party: { type: "enum", values: PARTIES },
    status: { type: "enum", values: TICKET_STATUSES },
    search,
    ...pagination,
  }),
  controller.listSupportTickets
);
for (const party of PARTIES) {
  const handlers = controller.supportTicketHandlers(party);
  supportRouter.get(`/${party}/:id`, idParam("id"), handlers.get);
  supportRouter.post(
    `/${party}/:id/replies`,
    idParam("id"),
    body({ message: { type: "string", required: true, min: 1, max: 2000 } }),
    handlers.reply
  );
  supportRouter.post(
    `/${party}/:id/status`,
    idParam("id"),
    body({ status: { type: "enum", values: TICKET_STATUSES, required: true } }),
    handlers.setStatus
  );
}

// /admin/product-requests
const productRequestRouter = express.Router();
productRequestRouter.get(
  "/",
  query({
    status: { type: "enum", values: ["pending", "approved", "rejected"] },
    vendorId: { type: "uuid" },
    search,
    ...pagination,
  }),
  controller.listProductRequests
);
productRequestRouter.post(
  "/:id/review",
  idParam("id"),
  body({
    status: { type: "enum", values: ["approved", "rejected"], required: true },
    adminNote: { type: "string", nullable: true, max: 500 },
  }),
  controller.reviewProductRequest
);

// /admin/payouts
const payoutRouter = express.Router();
payoutRouter.get(
  "/",
  query({
    party: { type: "enum", values: PARTIES },
    status: { type: "enum", values: ["processing", "completed", "failed"] },
    search,
    ...pagination,
  }),
  controller.listPayouts
);
for (const party of PARTIES) {
  payoutRouter.post(
    `/${party}/:id/status`,
    idParam("id"),
    body({
      status: { type: "enum", values: ["completed", "failed"], required: true },
      reason: { type: "string", nullable: true, max: 500 },
    }),
    controller.closePayout(party)
  );
}

// /admin/cod-deposits
const codDepositRouter = express.Router();
codDepositRouter.get(
  "/",
  query({
    status: { type: "enum", values: ["deposited", "verified"] },
    riderId: { type: "uuid" },
    search,
    ...pagination,
  }),
  controller.listCodDeposits
);
codDepositRouter.post(
  "/:id/verify",
  idParam("id"),
  body({ note: { type: "string", nullable: true, max: 500 } }),
  controller.verifyCodDeposit
);

// /admin/reviews
const reviewRouter = express.Router();
reviewRouter.get(
  "/",
  query({
    storeId: { type: "uuid" },
    rating: { type: "number", integer: true, min: 1, max: 5 },
    ...pagination,
  }),
  controller.listReviews
);

module.exports = { supportRouter, productRequestRouter, payoutRouter, codDepositRouter, reviewRouter };
