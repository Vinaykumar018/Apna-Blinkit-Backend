const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { pageMeta } = require("../../utils/rows");
const repo = require("./delivery.repository");
const service = require("./delivery.service");

function health(req, res) {
  return sendSuccess(res, { message: "Delivery module is ready" });
}

async function list(req, res) {
  const { items, total } = await repo.listTasks(req.validQuery);
  return sendSuccess(res, { message: "Delivery tasks fetched", data: items, meta: pageMeta(req.validQuery, total) });
}

async function getById(req, res) {
  const task = await repo.findTask(req.params.id);
  if (!task) throw new ApiError(404, "Delivery task not found");
  return sendSuccess(res, { message: "Delivery task fetched", data: task });
}

async function assign(req, res) {
  const task = await service.assign(
    req.params.id,
    req.body.riderId,
    req.user.id,
    req.body.reason
  );
  return sendSuccess(res, { message: "Delivery task assigned", data: task });
}

async function listAssigned(req, res) {
  const { items, total } = await repo.listTasks({
    ...req.validQuery,
    riderId: req.user.id,
  });
  return sendSuccess(res, {
    message: "Assigned deliveries fetched",
    data: items,
    meta: pageMeta(req.validQuery, total),
  });
}

async function accept(req, res) {
  const task = await service.accept(req.params.id, req.user.id);
  return sendSuccess(res, { message: "Delivery task accepted", data: task });
}

async function reject(req, res) {
  const task = await service.reject(req.params.id, req.user.id, req.body.reason);
  return sendSuccess(res, { message: "Delivery task rejected", data: task });
}

async function pickup(req, res) {
  const task = await service.pickup(req.params.id, req.params.stopId, req.user.id);
  return sendSuccess(res, { message: "Pickup confirmed", data: task });
}

async function deliver(req, res) {
  const task = await service.deliver(req.params.id, req.user.id, req.body.otp);
  return sendSuccess(res, { message: "Delivered", data: task });
}

module.exports = { health, list, getById, assign, listAssigned, accept, reject, pickup, deliver };
