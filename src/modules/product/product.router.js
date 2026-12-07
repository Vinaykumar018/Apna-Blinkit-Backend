const express = require("express");
const controller = require("./product.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { imageBody } = require("../../utils/image");

const BASE_UNITS = ["g", "kg", "ml", "l", "piece", "pack", "dozen", "bunch"];

const productFields = {
  categoryId: { type: "uuid", required: true },
  name: { type: "string", required: true, max: 160 },
  brand: { type: "string", nullable: true, max: 100 },
  description: { type: "string", nullable: true, max: 2000 },
  searchAliases: {
    type: "array",
    items: { type: "string", max: 60, lowercase: true },
    maxItems: 20,
    unique: true,
  },
  hsnCode: { type: "string", nullable: true, pattern: /^\d{4,8}$/, patternMessage: "hsnCode must be 4 to 8 digits" },
  isRestricted: { type: "boolean" },
};

const variantFields = {
  name: { type: "string", max: 80 },
  sku: { type: "string", max: 40, uppercase: true, pattern: /^[A-Z0-9][A-Z0-9-]*$/, patternMessage: "sku can use letters, numbers and dashes" },
  barcode: { type: "string", nullable: true, max: 32, pattern: /^\d{6,32}$/, patternMessage: "barcode must be digits" },
  baseUnit: { type: "enum", values: BASE_UNITS, required: true },
  unitQuantity: { type: "number", required: true, min: 0.001, max: 1000000 },
  sortOrder: { type: "number", integer: true, min: 0, max: 100000 },
};

const createProductFields = {
  ...productFields,
  variants: { type: "array", items: { type: "object", fields: variantFields }, maxItems: 20 },
};

// Admin: mounted at /api/v1/admin/products behind the Super Admin check (D-022).
const adminRouter = express.Router();
adminRouter.get(
  "/",
  query({
    search: { type: "string", max: 100 },
    categoryId: { type: "uuid" },
    isActive: { type: "boolean" },
    ...pagination,
  }),
  controller.list
);
adminRouter.post("/", body(createProductFields), controller.create);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.patch("/:id", idParam("id"), body(productFields, { partial: true }), controller.update);
adminRouter.post(
  "/:id/status",
  idParam("id"),
  body({ isActive: { type: "boolean", required: true }, reason: { type: "string", nullable: true, max: 500 } }),
  controller.changeStatus
);
adminRouter.post("/:id/variants", idParam("id"), body(variantFields), controller.createVariant);
// Pictures: the request body is the image file itself (JPEG, PNG or WebP).
adminRouter.post("/:id/images", idParam("id"), imageBody, controller.uploadImage);
adminRouter.put(
  "/:id/images/order",
  idParam("id"),
  body({ imageIds: { type: "array", items: { type: "uuid" }, required: true, maxItems: 100, unique: true } }),
  controller.reorderImages
);
adminRouter.delete("/:id/images/:imageId", idParam("id", "imageId"), controller.deleteImage);

// Admin: mounted at /api/v1/admin/variants.
const variantAdminRouter = express.Router();
variantAdminRouter.get(
  "/",
  query({ search: { type: "string", max: 100 }, isActive: { type: "boolean" }, ...pagination }),
  controller.listVariants
);
variantAdminRouter.patch(
  "/:variantId",
  idParam("variantId"),
  body({ ...variantFields, isActive: { type: "boolean" } }, { partial: true }),
  controller.updateVariant
);

module.exports = { adminRouter, variantAdminRouter, BASE_UNITS };
