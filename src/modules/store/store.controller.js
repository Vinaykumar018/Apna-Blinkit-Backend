const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const serviceAreaRepository = require("../serviceArea/serviceArea.repository");
const vendorRepository = require("../vendor/vendor.repository");
const storeRepository = require("./store.repository");
const { STORE_STATUS_TRANSITIONS, STATUSES_NEEDING_REASON, activationProblems } = require("./store.modal");

function fieldError(field, message) {
  return new ApiError(400, message, [{ field, message }], "VALIDATION_ERROR");
}

async function getStoreOr404(id, db, options) {
  const store = await storeRepository.findStoreById(id, db, options);
  if (!store) throw new ApiError(404, "Store not found");
  return store;
}

async function withDetails(store, db) {
  const [zones, hours] = await Promise.all([
    storeRepository.listZones(store.id, db),
    storeRepository.listHours(store.id, db),
  ]);
  return { ...store, zones, hours };
}

/** Run a change to one store in a transaction and record it in the audit log. */
async function changeStore(req, action, change) {
  return withTransaction(async (db) => {
    const before = await withDetails(await getStoreOr404(req.params.id, db, { lock: true }), db);
    const auditExtra = await change(before, db);
    const after = await withDetails(await storeRepository.findStoreById(before.id, db), db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action,
      entityType: "store",
      entityId: before.id,
      before,
      after: auditExtra ? { ...after, ...auditExtra } : after,
    });
    return after;
  });
}

// ---------------------------------------------------------------- public

/** Stores and hubs a customer can order from in a town or zone. */
async function listPublic(req, res) {
  const { serviceAreaId, zoneId } = req.validQuery;
  if (!serviceAreaId && !zoneId) {
    throw fieldError("serviceAreaId", "Pass serviceAreaId or zoneId");
  }
  const stores = await storeRepository.listPublicStores({ serviceAreaId, zoneId });
  return sendSuccess(res, { message: "Stores fetched", data: stores });
}

// ---------------------------------------------------------------- admin

async function list(req, res) {
  const { items, total } = await storeRepository.listStores(req.validQuery);
  return sendSuccess(res, { message: "Stores fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  const store = await withDetails(await getStoreOr404(req.params.id));
  return sendSuccess(res, { message: "Store fetched", data: store });
}

async function create(req, res) {
  const input = req.body;
  if (input.sourceType === "hub" && input.vendorId) {
    throw fieldError("vendorId", "A hub belongs to the platform and has no vendor");
  }
  if (input.sourceType === "partner_store" && !input.vendorId) {
    throw fieldError("vendorId", "vendorId is required for a partner store");
  }

  const store = await withTransaction(async (db) => {
    if (!(await serviceAreaRepository.findAreaById(input.serviceAreaId, db))) {
      throw fieldError("serviceAreaId", "Service area not found");
    }
    if (input.vendorId) {
      const vendor = await vendorRepository.findVendorById(input.vendorId, db);
      if (!vendor) throw fieldError("vendorId", "Vendor not found");
      if (vendor.status === "rejected") throw new ApiError(409, "This vendor was rejected; re-open it first");
    }
    const id = await storeRepository.createStore(input, db);
    const created = await withDetails(await storeRepository.findStoreById(id, db), db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: `store.create`,
      entityType: "store",
      entityId: id,
      after: created,
    });
    return created;
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: "Store created. Add zones and hours, then activate it.",
    data: store,
  });
}

async function update(req, res) {
  const store = await changeStore(req, "store.update", async (before, db) => {
    await storeRepository.updateStore(before.id, req.body, db);
  });
  return sendSuccess(res, { message: "Store updated", data: store });
}

/** Replace the zones a store delivers to. They must be in the store's own town. */
async function setZones(req, res) {
  const { zoneIds } = req.body;
  const store = await changeStore(req, "store.zones", async (before, db) => {
    const zones = await serviceAreaRepository.findZonesByIds(zoneIds, db);
    const known = new Map(zones.map((zone) => [zone.id, zone]));
    for (const id of zoneIds) {
      const zone = known.get(id);
      if (!zone) throw fieldError("zoneIds", `Zone ${id} not found`);
      if (zone.serviceAreaId !== before.serviceAreaId) {
        throw fieldError("zoneIds", `Zone ${zone.name} is in a different service area`);
      }
    }
    if (zoneIds.length === 0 && before.status === "active") {
      throw new ApiError(409, "An active store must deliver to at least one zone");
    }
    await storeRepository.replaceZones(before.id, zoneIds, db);
  });
  return sendSuccess(res, { message: "Store zones updated", data: store });
}

/** Replace the weekly opening hours (one opening per day). */
async function setHours(req, res) {
  const { hours } = req.body;
  for (const day of hours) {
    if (day.closesAt <= day.opensAt) {
      throw fieldError("hours", `Closing time must be after opening time (day ${day.dayOfWeek})`);
    }
  }
  if (new Set(hours.map((day) => day.dayOfWeek)).size !== hours.length) {
    throw fieldError("hours", "Each day can appear only once");
  }

  const store = await changeStore(req, "store.hours", async (before, db) => {
    if (hours.length === 0 && before.status === "active") {
      throw new ApiError(409, "An active store must have opening hours");
    }
    await storeRepository.replaceHours(before.id, hours, db);
  });
  return sendSuccess(res, { message: "Store hours updated", data: store });
}

/** Activate, suspend, reinstate or close a store. */
async function changeStatus(req, res) {
  const { status, reason = null } = req.body;
  const store = await changeStore(req, `store.status.${status}`, async (before, db) => {
    if (before.status === status) throw new ApiError(409, `Store is already ${status}`);
    if (!STORE_STATUS_TRANSITIONS[before.status].includes(status)) {
      throw new ApiError(409, `A ${before.status} store cannot be changed to ${status}`);
    }
    if (STATUSES_NEEDING_REASON.includes(status) && !reason) {
      throw fieldError("reason", `A reason is required to mark a store ${status}`);
    }
    if (status === "active") {
      const problems = activationProblems(before, before);
      if (problems.length) {
        throw new ApiError(409, "The store is not ready to go live", problems, "NOT_READY");
      }
    }
    // Only an active store takes orders, so leaving "active" also stops orders.
    await storeRepository.updateStore(
      before.id,
      status === "active" ? { status } : { status, isAcceptingOrders: false },
      db
    );
    return { reason };
  });
  return sendSuccess(res, { message: `Store is now ${status}`, data: store });
}

/** Open or pause taking orders (e.g. rush, stock count, closing early). */
async function setAccepting(req, res) {
  const { isAcceptingOrders } = req.body;
  const store = await changeStore(req, "store.accepting", async (before, db) => {
    if (isAcceptingOrders) {
      if (before.status !== "active") throw new ApiError(409, "Only an active store can take orders");
      if (before.sourceType === "partner_store" && before.vendorStatus !== "active") {
        throw new ApiError(409, "The store's vendor is not active");
      }
    }
    await storeRepository.updateStore(before.id, { isAcceptingOrders }, db);
  });
  return sendSuccess(res, {
    message: isAcceptingOrders ? "Store is taking orders" : "Store has paused orders",
    data: store,
  });
}

// ---------------------------------------------------------------- vendor app

/** The signed-in vendor's own (approved) business. */
async function currentVendor(req) {
  const vendor = await vendorRepository.findVendorByUserId(req.user.id);
  if (!vendor || vendor.status !== "active") {
    throw new ApiError(403, "Your vendor account is not active", [], "FORBIDDEN");
  }
  return vendor;
}

async function listMine(req, res) {
  const vendor = await currentVendor(req);
  const { items } = await storeRepository.listStores({ vendorId: vendor.id, page: 1, pageSize: 100 });
  return sendSuccess(res, { message: "Your stores fetched", data: items });
}

/** A vendor pauses or resumes orders for one of their own stores. */
async function setMyAccepting(req, res) {
  const vendor = await currentVendor(req);
  const store = await storeRepository.findStoreById(req.params.id);
  // Someone else's store looks the same as a missing one.
  if (!store || store.vendorId !== vendor.id) throw new ApiError(404, "Store not found");
  return setAccepting(req, res);
}

module.exports = {
  listPublic,
  list,
  getById,
  create,
  update,
  setZones,
  setHours,
  changeStatus,
  setAccepting,
  listMine,
  setMyAccepting,
};
