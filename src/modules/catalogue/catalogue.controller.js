const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { pageMeta } = require("../../utils/rows");
const repo = require("./catalogue.repository");

function fieldError(field, message) {
  return new ApiError(400, message, [{ field, message }], "VALIDATION_ERROR");
}

async function assertZoneLive(zoneId) {
  const live = await repo.zoneIsLive(zoneId);
  if (live === null) throw fieldError("zoneId", "zoneId does not match a delivery zone");
  if (!live) throw new ApiError(409, "We do not deliver to this area yet", [], "NOT_SERVICEABLE");
}

/** Shops a customer can browse: GET /stores?zoneId= (from the delivery address) or ?serviceAreaId=. */
async function listStores(req, res) {
  const { zoneId, serviceAreaId } = req.validQuery;
  if (!zoneId && !serviceAreaId) throw fieldError("zoneId", "Pass zoneId or serviceAreaId");
  if (zoneId) await assertZoneLive(zoneId);
  const stores = await repo.listStores({ zoneId, serviceAreaId });
  return sendSuccess(res, { message: "Stores fetched", data: stores });
}

async function getStoreOr404(id) {
  const store = await repo.findStore(id);
  if (!store) throw new ApiError(404, "Store not found");
  return store;
}

/** One shop with its hours and the categories it has items in. */
async function getStore(req, res) {
  const store = await getStoreOr404(req.params.id);
  const [hours, categories] = await Promise.all([repo.storeHours(store.id), repo.storeCategories(store.id)]);
  return sendSuccess(res, { message: "Store fetched", data: { ...store, hours, categories } });
}

/** A shop's products, each once with its pack sizes and prices. */
async function storeProducts(req, res) {
  const store = await getStoreOr404(req.params.id);
  const { items, total } = await repo.storeProducts(store.id, req.validQuery);
  return sendSuccess(res, {
    message: "Products fetched",
    data: items,
    meta: { ...pageMeta(req.validQuery, total), canOrderNow: store.canOrderNow },
  });
}

/** Search every shop delivering to the zone; each result names its shop. */
async function search(req, res) {
  await assertZoneLive(req.validQuery.zoneId);
  const { items, total } = await repo.search(req.validQuery);
  return sendSuccess(res, { message: "Search results", data: items, meta: pageMeta(req.validQuery, total) });
}

module.exports = { listStores, getStore, storeProducts, search };
