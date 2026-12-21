const express = require("express");
const controller = require("./listing.controller");
const { body, query, idParam, pagination } = require("../../utils/schema");
const { imageBody } = require("../../utils/image");

// Money is integer paise: ₹56.50 is 5650.
const paise = { type: "number", integer: true, min: 1, max: 10000000 };

const listFilters = query({
  storeId: { type: "uuid" },
  productId: { type: "uuid" },
  variantId: { type: "uuid" },
  search: { type: "string", max: 100 },
  isAvailable: { type: "boolean" },
  isActive: { type: "boolean" },
  stockMode: { type: "enum", values: ["tracked", "untracked"] },
  // Tracked listings at or below their low-stock level.
  lowStock: { type: "boolean" },
  // Tracked listings with (true) or without (false) free stock.
  inStock: { type: "boolean" },
  ...pagination,
});

const createFields = {
  variantId: { type: "uuid", required: true },
  pricePaise: { ...paise, required: true },
  mrpPaise: { ...paise, nullable: true },
  stockMode: { type: "enum", values: ["tracked", "untracked"] },
  isAvailable: { type: "boolean" },
};

const updateFields = {
  pricePaise: paise,
  mrpPaise: { ...paise, nullable: true },
  stockMode: { type: "enum", values: ["tracked", "untracked"] },
  isAvailable: { type: "boolean" },
  isActive: { type: "boolean" },
  // Warn when stock falls to this many packs; null = no warning.
  lowStockThreshold: { type: "number", integer: true, min: 0, max: 1000000, nullable: true },
};

// Vendors set price and availability; how stock is counted stays with the admin.
const { stockMode: _a, ...vendorCreateFields } = createFields;
const { stockMode: _b, ...vendorUpdateFields } = updateFields;

// Admin: /api/v1/admin/listings and /api/v1/admin/stores/:id/listings (Super Admin).
const adminRouter = express.Router();
adminRouter.get("/", listFilters, controller.list);
adminRouter.get("/:id", idParam("id"), controller.getById);
adminRouter.patch("/:id", idParam("id"), body(updateFields, { partial: true }), controller.update);

const adminStoreRouter = express.Router({ mergeParams: true });
adminStoreRouter.post("/", idParam("id"), body(createFields), controller.create);

// Vendor app: /api/v1/vendor/listings and /api/v1/vendor/stores/:id/listings (own stores only).
const vendorRouter = express.Router();
vendorRouter.get("/", listFilters, controller.listMine);
vendorRouter.patch("/:id", idParam("id"), body(vendorUpdateFields, { partial: true }), controller.updateMine);
vendorRouter.delete("/:id", idParam("id"), controller.removeMine);
vendorRouter.post("/:id/images", idParam("id"), imageBody, controller.addMyImage);
vendorRouter.delete(
  "/:id/images",
  idParam("id"),
  query({ key: { type: "string", required: true, max: 500 } }),
  controller.removeMyImage
);

const vendorStoreRouter = express.Router({ mergeParams: true });
vendorStoreRouter.post("/", idParam("id"), body(vendorCreateFields), controller.createMine);

module.exports = { adminRouter, adminStoreRouter, vendorRouter, vendorStoreRouter };
