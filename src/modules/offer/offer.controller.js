const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const storeRepository = require("../store/store.repository");
const vendorRepository = require("../vendor/vendor.repository");
const repo = require("./offer.repository");

function fieldError(field, message) {
  return new ApiError(400, message, [{ field, message }], "VALIDATION_ERROR");
}

function parseTimestamp(value, field) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) {
    throw fieldError(field, `${field} must be a valid ISO date/time`);
  }
  return new Date(time).toISOString();
}

function assertOfferRules({ discountType, discountValue, appliesTo, listingIds, startsAt, endsAt }) {
  if (discountType === "percentage" && (discountValue < 1 || discountValue > 100)) {
    throw fieldError("discountValue", "Percentage discount must be between 1 and 100");
  }
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw fieldError("endsAt", "endsAt must be after startsAt");
  }
  if (appliesTo === "selected_products" && (!Array.isArray(listingIds) || listingIds.length === 0)) {
    throw fieldError("listingIds", "Select at least one store product for this offer");
  }
}

async function assertStoreListingsValid(storeId, listingIds, db) {
  if (!listingIds.length) return;
  const found = await repo.findStoreListingIds(storeId, listingIds, db);
  if (found.length !== listingIds.length) {
    throw fieldError("listingIds", "Every selected product must belong to this store");
  }
}

async function currentVendor(req) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function getVendorOfferOr404(id, vendorId, db, options) {
  const offer = await repo.findById(id, db, options);
  if (!offer || offer.vendorId !== vendorId) throw new ApiError(404, "Offer not found");
  return offer;
}

async function audit(db, req, action, before, after) {
  await auditRepository.record(db, {
    actorId: req.user.id,
    action,
    entityType: "store_offer",
    entityId: (after || before).id,
    before,
    after,
  });
}

// ---------------------------------------------------------------- admin

async function list(req, res) {
  const { items, total } = await repo.list(req.validQuery);
  return sendSuccess(res, { message: "Offers fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

// ---------------------------------------------------------------- vendor

async function listMine(req, res) {
  const vendor = await currentVendor(req);
  const { items, total } = await repo.list({ ...req.validQuery, vendorId: vendor.id });
  return sendSuccess(res, { message: "Your offers fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getMine(req, res) {
  const vendor = await currentVendor(req);
  const offer = await getVendorOfferOr404(req.params.id, vendor.id);
  return sendSuccess(res, { message: "Offer fetched", data: offer });
}

async function createMine(req, res) {
  const vendor = await currentVendor(req);
  const input = req.body;
  const startsAt = parseTimestamp(input.startsAt, "startsAt");
  const endsAt = parseTimestamp(input.endsAt, "endsAt");
  const appliesTo = input.appliesTo ?? "all_products";
  const listingIds = appliesTo === "selected_products" ? input.listingIds ?? [] : [];

  assertOfferRules({
    discountType: input.discountType,
    discountValue: input.discountValue,
    appliesTo,
    listingIds,
    startsAt,
    endsAt,
  });

  const offer = await withTransaction(async (db) => {
    const store = await storeRepository.findStoreById(req.params.id, db);
    if (!store || store.vendorId !== vendor.id) throw new ApiError(404, "Store not found");
    if (store.status === "closed") throw new ApiError(409, "This store is closed");

    if (appliesTo === "selected_products") {
      await assertStoreListingsValid(store.id, listingIds, db);
    }

    const id = await repo.create(
      {
        storeId: store.id,
        discountType: input.discountType,
        discountValue: input.discountValue,
        appliesTo,
        minOrderPaise: input.minOrderPaise ?? null,
        startsAt,
        endsAt,
        isActive: input.isActive ?? true,
        actorId: req.user.id,
      },
      listingIds,
      db
    );
    const created = await repo.findById(id, db);
    await audit(db, req, "store_offer.create", null, created);
    return created;
  });

  return sendSuccess(res, { statusCode: 201, message: "Offer created", data: offer });
}

async function updateMine(req, res) {
  const vendor = await currentVendor(req);
  const input = req.body;

  const offer = await withTransaction(async (db) => {
    const before = await getVendorOfferOr404(req.params.id, vendor.id, db, { lock: true });
    const discountType = input.discountType ?? before.discountType;
    const discountValue = input.discountValue ?? before.discountValue;
    const appliesTo = input.appliesTo ?? before.appliesTo;
    const startsAt = input.startsAt !== undefined ? parseTimestamp(input.startsAt, "startsAt") : before.startsAt;
    const endsAt = input.endsAt !== undefined ? parseTimestamp(input.endsAt, "endsAt") : before.endsAt;
    const listingIds =
      appliesTo === "all_products"
        ? []
        : input.listingIds !== undefined
          ? input.listingIds
          : before.listingIds;

    assertOfferRules({
      discountType,
      discountValue,
      appliesTo,
      listingIds,
      startsAt,
      endsAt,
    });

    if (appliesTo === "selected_products" && input.listingIds !== undefined) {
      await assertStoreListingsValid(before.storeId, listingIds, db);
    }

    const changes = {
      updatedBy: req.user.id,
      ...(input.discountType !== undefined ? { discountType } : {}),
      ...(input.discountValue !== undefined ? { discountValue } : {}),
      ...(input.appliesTo !== undefined ? { appliesTo } : {}),
      ...(input.minOrderPaise !== undefined ? { minOrderPaise: input.minOrderPaise } : {}),
      ...(input.startsAt !== undefined ? { startsAt } : {}),
      ...(input.endsAt !== undefined ? { endsAt } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    };

    await repo.update(
      before.id,
      changes,
      input.listingIds !== undefined || input.appliesTo !== undefined ? listingIds : undefined,
      db
    );
    const after = await repo.findById(before.id, db);
    await audit(db, req, "store_offer.update", before, after);
    return after;
  });

  return sendSuccess(res, { message: "Offer updated", data: offer });
}

async function setEnabledMine(req, res) {
  const vendor = await currentVendor(req);
  const { isActive } = req.body;

  const offer = await withTransaction(async (db) => {
    const before = await getVendorOfferOr404(req.params.id, vendor.id, db, { lock: true });
    await repo.update(before.id, { isActive, updatedBy: req.user.id }, undefined, db);
    const after = await repo.findById(before.id, db);
    await audit(db, req, "store_offer.toggle", before, after);
    return after;
  });

  return sendSuccess(res, {
    message: isActive ? "Offer activated" : "Offer paused",
    data: offer,
  });
}

async function removeMine(req, res) {
  const vendor = await currentVendor(req);
  await withTransaction(async (db) => {
    const before = await getVendorOfferOr404(req.params.id, vendor.id, db, { lock: true });
    await repo.remove(before.id, db);
    await audit(db, req, "store_offer.delete", before, null);
  });
  return sendSuccess(res, { message: "Offer deleted" });
}

module.exports = {
  list,
  listMine,
  getMine,
  createMine,
  updateMine,
  setEnabledMine,
  removeMine,
};
