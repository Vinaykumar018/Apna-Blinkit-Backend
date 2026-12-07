const express = require("express");
const controller = require("./category.controller");
const { body, idParam } = require("../../utils/schema");
const { imageBody } = require("../../utils/image");

const fields = {
  name: { type: "string", required: true, max: 100 },
  parentId: { type: "uuid", nullable: true },
  sortOrder: { type: "number", integer: true, min: 0, max: 100000 },
  isActive: { type: "boolean" },
};
const { isActive: _ignored, ...createFields } = fields;

// Public: GET /api/v1/categories (active ones, for the apps).
const publicRouter = express.Router();
publicRouter.get("/", controller.listPublic);

// Admin: mounted at /api/v1/admin/categories behind the Super Admin check (D-022).
const adminRouter = express.Router();
adminRouter.get("/", controller.list);
adminRouter.post("/", body(createFields), controller.create);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.patch("/:id", idParam("id"), body(fields, { partial: true }), controller.update);
// One picture per category: the request body is the image file itself.
adminRouter.put("/:id/image", idParam("id"), imageBody, controller.setImage);
adminRouter.delete("/:id/image", idParam("id"), controller.removeImage);

module.exports = { publicRouter, adminRouter };
