const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { withTransaction } = require("../../config/db");
const authRepository = require("../auth/auth.repository");
const serviceAreaRepository = require("../serviceArea/serviceArea.repository");
const repo = require("./address.repository");

// Guards against abuse; not a business rule. Raise it if real customers need more.
const MAX_ADDRESSES = 20;

/**
 * Orders can only go to a zone that is switched on, in a town that is switched
 * on (docs: "Address book and serviceability validation").
 */
async function assertServiceableZone(zoneId, db) {
  const zone = await serviceAreaRepository.findZoneById(zoneId, db);
  if (!zone) {
    throw new ApiError(400, "Choose a delivery area from the list", [
      { field: "zoneId", message: "zoneId does not match a delivery area" },
    ], "VALIDATION_ERROR");
  }
  const area = await serviceAreaRepository.findAreaById(zone.serviceAreaId, db);
  if (!zone.isActive || !area.isActive) {
    throw new ApiError(409, "We do not deliver to this area yet", [
      { field: "zoneId", message: `${zone.name}, ${area.name} is not served yet` },
    ], "NOT_SERVICEABLE");
  }
}

async function getOwnOr404(userId, id, db) {
  const address = await repo.findOwn(userId, id, db);
  if (!address) throw new ApiError(404, "Address not found");
  return address;
}

// ---------------------------------------------------------------- customer app

async function list(req, res) {
  const addresses = await repo.listForUser(req.user.id);
  return sendSuccess(res, { message: "Addresses fetched", data: addresses });
}

async function getById(req, res) {
  const address = await getOwnOr404(req.user.id, req.params.id);
  return sendSuccess(res, { message: "Address fetched", data: address });
}

async function create(req, res) {
  const address = await withTransaction(async (db) => {
    await repo.lockUser(req.user.id, db);
    const count = await repo.countForUser(req.user.id, db);
    if (count >= MAX_ADDRESSES) {
      throw new ApiError(409, `You can save up to ${MAX_ADDRESSES} addresses. Delete one first.`);
    }
    await assertServiceableZone(req.body.zoneId, db);

    // Name and phone default to the customer's own; the first address is the default.
    const user = await authRepository.findUserById(req.user.id, db);
    const isDefault = count === 0 || req.body.isDefault === true;
    if (isDefault) await repo.clearDefault(req.user.id, db);
    const id = await repo.create(
      req.user.id,
      {
        ...req.body,
        recipientName: req.body.recipientName || user.name,
        phone: req.body.phone || user.phone,
        isDefault,
      },
      db
    );
    return repo.findOwn(req.user.id, id, db);
  });
  return sendSuccess(res, { statusCode: 201, message: "Address saved", data: address });
}

async function update(req, res) {
  const { isDefault, ...changes } = req.body;
  const address = await withTransaction(async (db) => {
    await repo.lockUser(req.user.id, db);
    const before = await getOwnOr404(req.user.id, req.params.id, db);
    if (changes.zoneId && changes.zoneId !== before.zoneId) await assertServiceableZone(changes.zoneId, db);
    await repo.update(before.id, changes, db);
    if (isDefault === true && !before.isDefault) {
      await repo.clearDefault(req.user.id, db);
      await repo.setDefault(before.id, db);
    }
    return repo.findOwn(req.user.id, before.id, db);
  });
  return sendSuccess(res, { message: "Address updated", data: address });
}

async function makeDefault(req, res) {
  const address = await withTransaction(async (db) => {
    await repo.lockUser(req.user.id, db);
    const before = await getOwnOr404(req.user.id, req.params.id, db);
    if (!before.isDefault) {
      await repo.clearDefault(req.user.id, db);
      await repo.setDefault(before.id, db);
    }
    return repo.findOwn(req.user.id, before.id, db);
  });
  return sendSuccess(res, { message: "Default address changed", data: address });
}

async function remove(req, res) {
  await withTransaction(async (db) => {
    await repo.lockUser(req.user.id, db);
    const before = await getOwnOr404(req.user.id, req.params.id, db);
    await repo.remove(before.id, db);
    if (before.isDefault) await repo.promoteNewest(req.user.id, db);
  });
  return sendSuccess(res, { message: "Address deleted", data: null });
}

// ---------------------------------------------------------------- admin (support)

async function listForCustomer(req, res) {
  const user = await authRepository.findUserById(req.params.id);
  if (!user) throw new ApiError(404, "User not found");
  const addresses = await repo.listForUser(user.id);
  return sendSuccess(res, { message: "Addresses fetched", data: addresses });
}

module.exports = { list, getById, create, update, makeDefault, remove, listForCustomer, MAX_ADDRESSES };
