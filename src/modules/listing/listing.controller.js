const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const storeRepository = require("../store/store.repository");
const productRepository = require("../product/product.repository");
const vendorRepository = require("../vendor/vendor.repository");
const repo = require("./listing.repository");

function fieldError(field, message) {
  return new ApiError(400, message, [{ field, message }], "VALIDATION_ERROR");
}

/** The selling price may not exceed the printed MRP. */
function assertPriceWithinMrp(pricePaise, mrpPaise) {
  if (mrpPaise !== null && mrpPaise !== undefined && pricePaise > mrpPaise) {
    throw fieldError("pricePaise", "The price cannot be more than the MRP");
  }
}

async function getListingOr404(id, db, options) {
  const listing = await repo.findById(id, db, options);
  if (!listing) throw new ApiError(404, "Listing not found");
  return listing;
}

/** Active vendor of the signed-in user (vendor app). */
async function currentVendor(req) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function audit(db, req, action, before, after) {
  await auditRepository.record(db, {
    actorId: req.user.id,
    action,
    entityType: "store_listing",
    entityId: (after || before).id,
    before,
    after,
  });
}

/**
 * Add a pack size to a store. `vendorId` limits it to that vendor's own store.
 * Hubs track stock counts; partner stores mark items available by hand, unless set otherwise.
 */
async function createListing(req, storeId, input, { vendorId = null, allowStockMode = true } = {}) {
  return withTransaction(async (db) => {
    const store = await storeRepository.findStoreById(storeId, db);
    if (!store || (vendorId && store.vendorId !== vendorId)) throw new ApiError(404, "Store not found");
    if (store.status === "closed") throw new ApiError(409, "This store is closed");

    const variant = await productRepository.findVariantById(input.variantId, db);
    if (!variant) throw fieldError("variantId", "variantId does not match a pack size");
    if (await repo.findByStoreAndVariant(store.id, variant.id, db)) {
      throw new ApiError(409, "This store already lists this pack size. Edit that listing instead.");
    }
    assertPriceWithinMrp(input.pricePaise, input.mrpPaise);

    const defaultMode = store.sourceType === "hub" ? "tracked" : "untracked";
    const id = await repo.create(
      {
        ...input,
        storeId: store.id,
        stockMode: (allowStockMode && input.stockMode) || defaultMode,
        updatedBy: req.user.id,
      },
      db
    );
    const created = await repo.findById(id, db);
    await audit(db, req, "store_listing.create", null, created);
    return created;
  });
}

async function updateListing(req, id, changes, { vendorId = null } = {}) {
  return withTransaction(async (db) => {
    const before = await getListingOr404(id, db, { lock: true });
    if (vendorId && before.vendorId !== vendorId) throw new ApiError(404, "Listing not found");
    const price = changes.pricePaise ?? before.pricePaise;
    const mrp = changes.mrpPaise !== undefined ? changes.mrpPaise : before.mrpPaise;
    assertPriceWithinMrp(price, mrp);

    await repo.update(before.id, { ...changes, updatedBy: req.user.id }, db);
    const after = await repo.findById(before.id, db);
    // Price changes are kept in the audit log ("last updated by and timestamp").
    await audit(db, req, "store_listing.update", before, after);
    return after;
  });
}

// ---------------------------------------------------------------- admin

async function list(req, res) {
  const { items, total } = await repo.list(req.validQuery);
  return sendSuccess(res, { message: "Listings fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  return sendSuccess(res, { message: "Listing fetched", data: await getListingOr404(req.params.id) });
}

async function create(req, res) {
  const listing = await createListing(req, req.params.id, req.body);
  return sendSuccess(res, { statusCode: 201, message: "Listing added", data: listing });
}

async function update(req, res) {
  const listing = await updateListing(req, req.params.id, req.body);
  return sendSuccess(res, { message: "Listing updated", data: listing });
}

// ---------------------------------------------------------------- vendor app

async function listMine(req, res) {
  const vendor = await currentVendor(req);
  const { items, total } = await repo.list({ ...req.validQuery, vendorId: vendor.id });
  return sendSuccess(res, { message: "Your listings fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function createMine(req, res) {
  const vendor = await currentVendor(req);
  const listing = await createListing(req, req.params.id, req.body, { vendorId: vendor.id, allowStockMode: false });
  return sendSuccess(res, { statusCode: 201, message: "Listing added", data: listing });
}

async function updateMine(req, res) {
  const vendor = await currentVendor(req);
  const listing = await updateListing(req, req.params.id, req.body, { vendorId: vendor.id });
  return sendSuccess(res, { message: "Listing updated", data: listing });
}

module.exports = { list, getById, create, update, listMine, createMine, updateMine };
