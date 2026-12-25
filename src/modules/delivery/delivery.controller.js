const ApiError = require("../../utils/ApiError");
const { sendSuccess } = require("../../utils/apiResponse");
const { pageMeta } = require("../../utils/rows");
const repo = require("./delivery.repository");
const exceptions = require("./delivery-exception.repository");
const service = require("./delivery.service");
const returns = require("./delivery-return.service");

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

async function getMyTaskById(req, res) {
  const task = await repo.findTask(req.params.id);
  if (!task || task.riderId !== req.user.id) {
    throw new ApiError(404, "Delivery task not found");
  }
  return sendSuccess(res, { message: "Delivery task fetched", data: task });
}

async function getPerformance(req, res) {
  const data = await repo.getRiderPerformance(req.user.id, req.validQuery.period);
  return sendSuccess(res, { message: "Performance stats fetched", data });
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
  const task = await service.pickup(req.params.id, req.params.stopId, req.user.id, req.body.pickupCode);
  return sendSuccess(res, { message: "Pickup confirmed", data: task });
}

async function deliver(req, res) {
  const task = await service.deliver(req.params.id, req.user.id, req.body.otp);
  return sendSuccess(res, { message: "Delivered", data: task });
}

async function reportException(req, res) {
  const { exception, replayed } = await service.reportException(req.params.id, req.user.id, req.body);
  return sendSuccess(res, {
    statusCode: replayed ? 200 : 201,
    message: replayed ? "Delivery exception already reported" : "Delivery exception reported",
    data: exception,
  });
}

async function listExceptions(req, res) {
  const { items, total } = await exceptions.list(req.validQuery);
  return sendSuccess(res, {
    message: "Delivery exceptions fetched", data: items, meta: pageMeta(req.validQuery, total),
  });
}

async function listRecoverableAssignments(req, res) {
  const { items, total, timeoutMinutes } = await service.listRecoverableAssignments(req.validQuery);
  return sendSuccess(res, {
    message: "Recoverable assignments fetched",
    data: items,
    meta: { ...pageMeta(req.validQuery, total), timeoutMinutes },
  });
}

async function recoverAssignment(req, res) {
  const data = await service.recoverAssignment(req.params.id, req.user.id, req.body.reason);
  return sendSuccess(res, { message: "Delivery assignment recovered", data });
}

async function resumeException(req, res) {
  const data = await service.resumeException(req.params.id, req.params.exceptionId, req.user.id, req.body.note);
  return sendSuccess(res, { message: "Delivery resumed", data });
}

async function getReturn(req, res) {
  const data = await returns.getReturn(req.params.id, req.params.exceptionId);
  return sendSuccess(res, { message: "Delivery return fetched", data });
}

async function confirmReturn(req, res) {
  const data = await returns.confirmReturn(req.params.id, req.params.exceptionId, req.user.id, req.body);
  return sendSuccess(res, { message: "Delivery return confirmed", data });
}

async function recordCod(req, res) {
  const data = await returns.recordCod(req.params.id, req.params.exceptionId, req.user.id, req.body);
  return sendSuccess(res, { message: "COD observation recorded", data });
}

module.exports = {
  health, list, getById, assign, listAssigned, getMyTaskById, getPerformance,
  accept, reject, pickup, deliver,
  reportException, listExceptions, resumeException, getReturn, confirmReturn, recordCod,
  listRecoverableAssignments, recoverAssignment,
};
