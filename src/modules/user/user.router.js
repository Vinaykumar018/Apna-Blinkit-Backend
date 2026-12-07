const express = require("express");
const controller = require("./user.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { AUTH_ROLES } = require("../auth/auth.modal");
const addressController = require("../address/address.controller");

// Admin: mounted at /api/v1/admin/users behind the Super Admin check.
const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({
    role: { type: "enum", values: AUTH_ROLES },
    isActive: { type: "boolean" },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.list
);
adminRouter.post(
  "/staff",
  body({
    name: { type: "string", required: true, max: 120 },
    phone: { type: "phone", required: true },
    email: { type: "string", nullable: true, max: 180, lowercase: true, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, patternMessage: "email is not valid" },
    password: { type: "password", required: true },
  }),
  controller.createStaff
);
adminRouter.get("/:id", idParam("id"), controller.getById);
// Full addresses are personal data: Super Admin only, for support (docs: security and privacy).
adminRouter.get("/:id/addresses", idParam("id"), addressController.listForCustomer);
adminRouter.post(
  "/:id/status",
  idParam("id"),
  body({ isActive: { type: "boolean", required: true }, reason: { type: "string", nullable: true, max: 500 } }),
  controller.changeStatus
);
adminRouter.post("/:id/sessions/revoke", idParam("id"), controller.revokeSessions);

module.exports = { adminRouter };
