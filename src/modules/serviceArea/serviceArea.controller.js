const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const { slugify, pageMeta } = require("../../utils/rows");
const auditRepository = require("../audit/audit.repository");
const repo = require("./serviceArea.repository");

// Village zones are served on a schedule and town zones on demand (docs D-004,
// D-005) unless the admin says otherwise.
const DEFAULT_DELIVERY_MODE = { town: "on_demand", village: "scheduled" };

async function getAreaOr404(id, db) {
  const area = await repo.findAreaById(id, db);
  if (!area) throw new ApiError(404, "Service area not found");
  return area;
}

// ---------------------------------------------------------------- public

/** Active towns and their active zones, for the customer app's location picker. */
async function listPublic(req, res) {
  const [areas, zones] = await Promise.all([
    repo.listAreas({ activeOnly: true }),
    repo.listActiveZonesByArea(),
  ]);
  const data = areas.map((area) => ({
    id: area.id,
    name: area.name,
    slug: area.slug,
    state: area.state,
    zones: zones
      .filter((zone) => zone.serviceAreaId === area.id)
      .map(({ id, name, zoneType, deliveryMode, pincode }) => ({ id, name, zoneType, deliveryMode, pincode })),
  }));
  return sendSuccess(res, { message: "Service areas fetched", data });
}

// ---------------------------------------------------------------- admin: areas

async function list(req, res) {
  const areas = await repo.listAreas();
  return sendSuccess(res, { message: "Service areas fetched", data: areas });
}

async function getById(req, res) {
  const area = await getAreaOr404(req.params.id);
  const zones = await repo.listZones(area.id);
  return sendSuccess(res, { message: "Service area fetched", data: { ...area, zones } });
}

async function create(req, res) {
  if (!slugify(req.body.name)) {
    throw new ApiError(400, "name must contain letters or numbers", [
      { field: "name", message: "name must contain letters or numbers" },
    ], "VALIDATION_ERROR");
  }
  const area = await withTransaction(async (db) => {
    const id = await repo.createArea(req.body, db);
    const created = await repo.findAreaById(id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "service_area.create",
      entityType: "service_area",
      entityId: id,
      after: created,
    });
    return created;
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Service area created. It stays off until you add zones and switch it on.",
    data: area,
  });
}

async function update(req, res) {
  const area = await withTransaction(async (db) => {
    if (!(await repo.lockArea(req.params.id, db))) throw new ApiError(404, "Service area not found");
    const before = await repo.findAreaById(req.params.id, db);

    if (req.body.isActive === true && before.activeZoneCount === 0) {
      throw new ApiError(409, "Add and switch on at least one zone before switching this service area on.");
    }

    await repo.updateArea(before.id, req.body, db);
    const after = await repo.findAreaById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "service_area.update",
      entityType: "service_area",
      entityId: before.id,
      before,
      after,
    });
    return after;
  });
  return sendSuccess(res, { message: "Service area updated", data: area });
}

// ---------------------------------------------------------------- admin: zones

async function listZones(req, res) {
  const { items, total } = await repo.listAllZones(req.validQuery);
  return sendSuccess(res, { message: "Zones fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getZone(req, res) {
  const zone = await repo.findZoneById(req.params.zoneId);
  if (!zone) throw new ApiError(404, "Zone not found");
  const area = await repo.findAreaById(zone.serviceAreaId);
  return sendSuccess(res, { message: "Zone fetched", data: { ...zone, serviceAreaName: area.name } });
}

async function createZone(req, res) {
  const zone = await withTransaction(async (db) => {
    if (!(await repo.lockArea(req.params.id, db))) throw new ApiError(404, "Service area not found");
    const input = {
      ...req.body,
      deliveryMode: req.body.deliveryMode || DEFAULT_DELIVERY_MODE[req.body.zoneType],
    };
    const id = await repo.createZone(req.params.id, input, db);
    const created = await repo.findZoneById(id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "zone.create",
      entityType: "zone",
      entityId: id,
      after: created,
    });
    return created;
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: "Zone created. It stays off until you switch it on.",
    data: zone,
  });
}

async function updateZone(req, res) {
  const zone = await withTransaction(async (db) => {
    const before = await repo.findZoneById(req.params.zoneId, db);
    if (!before) throw new ApiError(404, "Zone not found");
    await repo.lockArea(before.serviceAreaId, db);

    // A live service area must keep at least one active zone.
    if (req.body.isActive === false && before.isActive) {
      const area = await repo.findAreaById(before.serviceAreaId, db);
      if (area.isActive && area.activeZoneCount <= 1) {
        throw new ApiError(
          409,
          "This is the last active zone of a live service area. Switch the service area off first."
        );
      }
    }

    await repo.updateZone(before.id, req.body, db);
    const after = await repo.findZoneById(before.id, db);
    await auditRepository.record(db, {
      actorId: req.user.id,
      action: "zone.update",
      entityType: "zone",
      entityId: before.id,
      before,
      after,
    });
    return after;
  });
  return sendSuccess(res, { message: "Zone updated", data: zone });
}

module.exports = { listPublic, list, getById, create, update, createZone, listZones, getZone, updateZone };
