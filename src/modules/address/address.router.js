const express = require("express");
const controller = require("./address.controller");
const { body, idParam } = require("../../utils/schema");

const fields = {
  label: { type: "string", nullable: true, max: 40 },
  recipientName: { type: "string", max: 120 },
  phone: { type: "phone" },
  addressLine: { type: "string", required: true, min: 5, max: 500 },
  landmark: { type: "string", nullable: true, max: 200 },
  zoneId: { type: "uuid", required: true },
  latitude: { type: "number", nullable: true, min: -90, max: 90 },
  longitude: { type: "number", nullable: true, min: -180, max: 180 },
  isDefault: { type: "boolean" },
};

// Customer app: mounted at /api/v1/customer/addresses for role "customer".
const customerRouter = express.Router();
customerRouter.get("/", controller.list);
customerRouter.post("/", body(fields), controller.create);
customerRouter.get("/:id", idParam("id"), controller.getById);
customerRouter.patch("/:id", idParam("id"), body(fields, { partial: true }), controller.update);
customerRouter.post("/:id/default", idParam("id"), controller.makeDefault);
customerRouter.delete("/:id", idParam("id"), controller.remove);

module.exports = { customerRouter };
