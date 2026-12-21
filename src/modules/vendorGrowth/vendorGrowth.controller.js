const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const storeRepository = require("../store/store.repository");
const vendorRepository = require("../vendor/vendor.repository");
const repo = require("./vendorGrowth.repository");

async function currentVendor(req, db) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id, db);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function assertMyStore(vendorId, storeId, db) {
  const store = await storeRepository.findStoreById(storeId, db);
  if (!store || store.vendorId !== vendorId) {
    throw new ApiError(404, "Store not found");
  }
  return store;
}

async function listCatalogVariants(req, res) {
  const vendor = await currentVendor(req);
  const { storeId = null, search = "", unlistedOnly = false, page, pageSize } = req.validQuery;
  if (storeId) await assertMyStore(vendor.id, storeId);
  const { items, total } = await repo.searchCatalogVariants({
    storeId,
    search,
    unlistedOnly,
    page,
    pageSize,
  });
  return sendSuccess(res, {
    message: "Catalog variants fetched",
    data: items,
    meta: pageMeta({ page, pageSize }, total),
  });
}

async function listMyProductRequests(req, res) {
  const vendor = await currentVendor(req);
  const { page, pageSize } = req.validQuery;
  const { items, total } = await repo.listProductRequests(vendor.id, { page, pageSize });
  return sendSuccess(res, {
    message: "Product requests fetched",
    data: items,
    meta: pageMeta({ page, pageSize }, total),
  });
}

async function createMyProductRequest(req, res) {
  const input = req.body;
  const created = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    if (input.storeId) await assertMyStore(vendor.id, input.storeId, db);
    const requestRow = await repo.createProductRequest(
      {
        vendorId: vendor.id,
        storeId: input.storeId || null,
        productName: input.productName,
        packSize: input.packSize || null,
        categoryName: input.categoryName || null,
        notes: input.notes || null,
        requestedByUserId: req.user.id,
      },
      db
    );
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "vendor.product_request.create",
      entityType: "vendor_product_request",
      entityId: requestRow.id,
      after: requestRow,
    });
    return requestRow;
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: "Product request submitted for review",
    data: created,
  });
}

async function listMyStoreCategories(req, res) {
  const vendor = await currentVendor(req);
  await assertMyStore(vendor.id, req.params.id);
  const items = await repo.listStoreCategories(req.params.id);
  return sendSuccess(res, { message: "Store categories fetched", data: items });
}

async function addMyStoreCategory(req, res) {
  const created = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    await assertMyStore(vendor.id, req.params.id, db);
    const existing = await repo.findStoreCategoryByName(req.params.id, req.body.name, db);
    if (existing) {
      throw new ApiError(409, "This category already exists.", [], "CONFLICT");
    }
    const category = await repo.createStoreCategory(req.params.id, req.body.name, req.user.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "store.category.add",
      entityType: "store_category",
      entityId: category.id,
      after: category,
    });
    return category;
  });

  return sendSuccess(res, { statusCode: 201, message: "Category added", data: created });
}

async function removeMyStoreCategory(req, res) {
  const removed = await withTransaction(async (db) => {
    const vendor = await currentVendor(req, db);
    await assertMyStore(vendor.id, req.params.id, db);
    const deleted = await repo.deleteStoreCategory(req.params.id, req.params.categoryId, db);
    if (!deleted) throw new ApiError(404, "Custom store category not found");
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "store.category.remove",
      entityType: "store_category",
      entityId: deleted.id,
      before: deleted,
    });
    return deleted;
  });

  return sendSuccess(res, { message: "Category removed", data: removed });
}

async function getMyStoreAnalytics(req, res) {
  const vendor = await currentVendor(req);
  await assertMyStore(vendor.id, req.params.id);
  const { period = "month" } = req.validQuery;
  const analytics = await repo.getStoreAnalytics(req.params.id, { period });
  return sendSuccess(res, { message: "Store analytics fetched", data: analytics });
}

module.exports = {
  listCatalogVariants,
  listMyProductRequests,
  createMyProductRequest,
  listMyStoreCategories,
  addMyStoreCategory,
  removeMyStoreCategory,
  getMyStoreAnalytics,
};
