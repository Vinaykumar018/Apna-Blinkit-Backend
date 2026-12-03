const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const listingRepository = require("../listing/listing.repository");
const vendorRepository = require("../vendor/vendor.repository");
const repo = require("./inventory.repository");
const { recordMovement } = require("./inventory.service");

/**
 * Movements a person can record by hand, and how `quantity` is read:
 *   in    — stock added, quantity ≥ 1
 *   out   — stock removed, quantity ≥ 1
 *   delta — signed correction, quantity ≠ 0
 *   count — physical count; quantity is the new total (≥ 0)
 * Sales, reservations and their releases are recorded by orders, not by hand.
 * Transfers between locations are outside the MVP (docs §7).
 */
const MANUAL_TYPES = {
  opening_balance: "in",
  purchase_receipt: "in",
  return_restock: "in",
  damage: "out",
  expiry_wastage: "out",
  manual_adjustment: "delta",
  stock_count: "count",
};

function fieldError(field, message) {
  return new ApiError(400, message, [{ field, message }], "VALIDATION_ERROR");
}

async function currentVendor(req) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function listingFor(id, vendorId, db, options) {
  const listing = await listingRepository.findById(id, db, options);
  if (!listing || (vendorId && listing.vendorId !== vendorId)) throw new ApiError(404, "Listing not found");
  return listing;
}

async function addMovement(req, listingId, input, { vendorId = null } = {}) {
  const kind = MANUAL_TYPES[input.type];
  const { quantity } = input;
  if (kind === "delta" && quantity === 0) throw fieldError("quantity", "quantity cannot be 0");
  if (kind === "count" && quantity < 0) throw fieldError("quantity", "A count cannot be below 0");
  if ((kind === "in" || kind === "out") && quantity < 1) throw fieldError("quantity", "quantity must be at least 1");

  return withTransaction(async (db) => {
    const listing = await listingFor(listingId, vendorId, db);
    if (listing.stockMode !== "tracked") {
      const message = "This listing is marked available by hand, so its stock is not counted";
      throw new ApiError(409, message, [{ field: "stockMode", message }], "NOT_READY");
    }
    if (input.type === "opening_balance" && (await repo.hasMovements(db, listing.storeId, listing.variantId))) {
      throw new ApiError(409, "This item already has stock entries. Use a stock count to correct it.", [], "CONFLICT");
    }

    const movementId = await recordMovement(db, {
      storeId: listing.storeId,
      variantId: listing.variantId,
      type: input.type,
      onHandChange: kind === "in" ? quantity : kind === "out" ? -quantity : kind === "delta" ? quantity : 0,
      countedOnHand: kind === "count" ? quantity : undefined,
      reason: input.reason,
      referenceType: "manual",
      referenceText: input.reference ?? null,
      actorId: req.user.id,
    });
    const movement = await repo.findMovementById(movementId, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: `stock.${input.type}`,
      entityType: "stock_movement",
      entityId: movement.id,
      after: movement,
    });
    return { movement, listing: await listingRepository.findById(listing.id, db) };
  });
}

// ---------------------------------------------------------------- admin

async function listForListing(req, res) {
  await listingFor(req.params.id);
  const { items, total } = await repo.listMovements({ ...req.validQuery, listingId: req.params.id });
  return sendSuccess(res, { message: "Stock movements fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function create(req, res) {
  const data = await addMovement(req, req.params.id, req.body);
  return sendSuccess(res, { statusCode: 201, message: "Stock updated", data });
}

async function list(req, res) {
  const { items, total } = await repo.listMovements(req.validQuery);
  return sendSuccess(res, { message: "Stock movements fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

// ---------------------------------------------------------------- vendor app

async function listMineForListing(req, res) {
  const vendor = await currentVendor(req);
  await listingFor(req.params.id, vendor.id);
  const { items, total } = await repo.listMovements({ ...req.validQuery, listingId: req.params.id });
  return sendSuccess(res, { message: "Stock movements fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function createMine(req, res) {
  const vendor = await currentVendor(req);
  const data = await addMovement(req, req.params.id, req.body, { vendorId: vendor.id });
  return sendSuccess(res, { statusCode: 201, message: "Stock updated", data });
}

module.exports = { MANUAL_TYPES, listForListing, create, list, listMineForListing, createMine };
