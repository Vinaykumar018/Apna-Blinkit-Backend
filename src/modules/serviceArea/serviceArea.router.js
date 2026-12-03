const express = require("express");
const controller = require("./serviceArea.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");

const ZONE_TYPES = ["town", "village"];
const DELIVERY_MODES = ["on_demand", "scheduled"];

const areaFields = {
  name: { type: "string", required: true, max: 100 },
  state: { type: "string", required: true, max: 100 },
  isActive: { type: "boolean" },
};

const zoneFields = {
  name: { type: "string", required: true, max: 120 },
  zoneType: { type: "enum", values: ZONE_TYPES, required: true },
  deliveryMode: { type: "enum", values: DELIVERY_MODES },
  pincode: { type: "string", nullable: true, pattern: /^\d{6}$/, patternMessage: "pincode must be 6 digits" },
  isActive: { type: "boolean" },
};

const { isActive: _ignored, ...createAreaFields } = areaFields;
const { isActive: _ignored2, ...createZoneFields } = zoneFields;

// Public: GET /api/v1/service-areas
const publicRouter = express.Router();
publicRouter.get("/", controller.listPublic);

// Admin: mounted at /api/v1/admin/service-areas behind the Super Admin check.
const adminRouter = express.Router();
adminRouter.get("/", controller.list);
adminRouter.post("/", body(createAreaFields), controller.create);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.patch("/:id", idParam("id"), body(areaFields, { partial: true }), controller.update);
adminRouter.post("/:id/zones", idParam("id"), body(createZoneFields), controller.createZone);

// Admin: mounted at /api/v1/admin/zones.
const zoneAdminRouter = express.Router();
zoneAdminRouter.get(
  "/",
  query({
    serviceAreaId: { type: "uuid" },
    zoneType: { type: "enum", values: ZONE_TYPES },
    isActive: { type: "boolean" },
    search: { type: "string", max: 100 },
    ...pagination,
  }),
  controller.listZones
);
zoneAdminRouter.get("/:zoneId", idParam("zoneId"), controller.getZone);
zoneAdminRouter.patch("/:zoneId", idParam("zoneId"), body(zoneFields, { partial: true }), controller.updateZone);

module.exports = { publicRouter, adminRouter, zoneAdminRouter };
