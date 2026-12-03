const express = require("express");
const controller = require("./store.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { SOURCE_TYPES, STORE_STATUSES } = require("./store.modal");

const editableFields = {
  name: { type: "string", required: true, max: 160 },
  phone: { type: "phone", nullable: true },
  addressLine: { type: "string", required: true, max: 500 },
  latitude: { type: "number", nullable: true, min: -90, max: 90 },
  longitude: { type: "number", nullable: true, min: -180, max: 180 },
};

const createFields = {
  sourceType: { type: "enum", values: SOURCE_TYPES, required: true },
  vendorId: { type: "uuid", nullable: true },
  serviceAreaId: { type: "uuid", required: true },
  ...editableFields,
};

// Public: GET /api/v1/stores?serviceAreaId=...|zoneId=...
const publicRouter = express.Router();
publicRouter.get("/", query({ serviceAreaId: { type: "uuid" }, zoneId: { type: "uuid" } }), controller.listPublic);

// Admin: mounted at /api/v1/admin/stores behind the Super Admin check.
const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({
    sourceType: { type: "enum", values: SOURCE_TYPES },
    status: { type: "enum", values: STORE_STATUSES },
    serviceAreaId: { type: "uuid" },
    vendorId: { type: "uuid" },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.list
);
adminRouter.post("/", body(createFields), controller.create);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.patch("/:id", idParam("id"), body(editableFields, { partial: true }), controller.update);
adminRouter.put(
  "/:id/zones",
  idParam("id"),
  body({ zoneIds: { type: "array", items: { type: "uuid" }, maxItems: 200, unique: true, required: true } }),
  controller.setZones
);
adminRouter.put(
  "/:id/hours",
  idParam("id"),
  body({
    hours: {
      type: "array",
      maxItems: 7,
      required: true,
      items: {
        type: "object",
        fields: {
          dayOfWeek: { type: "number", integer: true, min: 0, max: 6, required: true },
          opensAt: { type: "time", required: true },
          closesAt: { type: "time", required: true },
        },
      },
    },
  }),
  controller.setHours
);
adminRouter.post(
  "/:id/status",
  idParam("id"),
  body({
    status: { type: "enum", values: STORE_STATUSES, required: true },
    reason: { type: "string", nullable: true, max: 500 },
  }),
  controller.changeStatus
);
adminRouter.patch(
  "/:id/accepting",
  idParam("id"),
  body({ isAcceptingOrders: { type: "boolean", required: true } }),
  controller.setAccepting
);

// Vendor app: mounted at /api/v1/vendor/stores for signed-in vendors.
const vendorRouter = express.Router();
vendorRouter.get("/", controller.listMine);
vendorRouter.patch(
  "/:id/accepting",
  idParam("id"),
  body({ isAcceptingOrders: { type: "boolean", required: true } }),
  controller.setMyAccepting
);

module.exports = { publicRouter, adminRouter, vendorRouter };
