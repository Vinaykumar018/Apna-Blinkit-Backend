const express = require("express");
const controller = require("./vendorOperations.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");

const TICKET_CATEGORIES = ["Order", "Product", "Settlement", "Store", "Other"];
const ACCESS_LEVELS = ["orders_and_products", "orders_only"];

const storeReviewsRouter = express.Router({ mergeParams: true });
storeReviewsRouter.get(
  "/",
  idParam("id"),
  query({
    rating: { type: "number", integer: true, min: 1, max: 5 },
    ...pagination,
  }),
  controller.listMyStoreReviews
);

const reviewsRouter = express.Router();
reviewsRouter.post(
  "/:id/reply",
  idParam("id"),
  body({ reply: { type: "string", required: true, min: 1, max: 1000 } }),
  controller.replyToReview
);

const supportRouter = express.Router();
supportRouter.get("/", query({ ...pagination }), controller.listMySupportTickets);
supportRouter.post(
  "/",
  body({
    storeId: { type: "uuid", nullable: true },
    category: { type: "enum", values: TICKET_CATEGORIES, required: true },
    reference: { type: "string", nullable: true, max: 160 },
    message: { type: "string", required: true, min: 3, max: 2000 },
  }),
  controller.createMySupportTicket
);
supportRouter.get("/:id", idParam("id"), controller.getMySupportTicket);
supportRouter.post(
  "/:id/replies",
  idParam("id"),
  body({ message: { type: "string", required: true, min: 1, max: 2000 } }),
  controller.replyToMySupportTicket
);

const storeStaffRouter = express.Router({ mergeParams: true });
storeStaffRouter.get("/", idParam("id"), controller.listMyStoreStaff);
storeStaffRouter.post(
  "/",
  idParam("id"),
  body({
    name: { type: "string", required: true, min: 1, max: 120 },
    phone: { type: "phone", required: true },
    accessLevel: { type: "enum", values: ACCESS_LEVELS, default: "orders_and_products" },
  }),
  controller.addMyStoreStaff
);
storeStaffRouter.patch(
  "/:staffId",
  idParam("id", "staffId"),
  body(
    {
      name: { type: "string", min: 1, max: 120 },
      accessLevel: { type: "enum", values: ACCESS_LEVELS },
      isEnabled: { type: "boolean" },
    },
    { partial: true }
  ),
  controller.updateMyStoreStaff
);
storeStaffRouter.delete("/:staffId", idParam("id", "staffId"), controller.removeMyStoreStaff);

module.exports = {
  storeReviewsRouter,
  reviewsRouter,
  supportRouter,
  storeStaffRouter,
};
